# Decisions

One line per decision: date — decision — why — who decided.

- 2026-11-28 — Deliver the Nuvio gap plan as one branch + PR per phase against Bucifer6/MediaMax — CI checks each phase on its own — owner.
- 2026-11-28 — IntroDB and AniSkip lookups are off until the admin turns them on — PRIVACY.md promises outside services only with the server owner's consent — Claude.
- 2026-11-28 — Saving segment timestamps ("Submit intro") and sending them to IntroDB is admin-only — it changes markers for everyone and uses the server's key, same as editing metadata — Claude.
- 2026-11-28 — Parental guide severities come from an admin-set URL template (default off); the card shows the content rating alone otherwise — the source Nuvio uses is an unknown third party and imdbapi.dev did not resolve — Claude.
- 2026-11-28 — AniSkip only for titles with a MyAnimeList id (NFO) — the id-mapping service (arm.haglund.dev) was unreachable; no extra outside service added — Claude.
- 2026-11-28 — Crowd segments never replace local markers; one marker per type, local → IntroDB → AniSkip — local detection matches the actual file — Claude.
- 2026-11-28 — Playback waits at most 1.2 s for crowd segments — never hold a stream up for an optional feature — Claude.
- 2026-11-28 — AutoSync returns a time map applied by the players (nothing saved) — no stream restart, works on every client, easy to undo — Claude.
- 2026-11-28 — `skipIntros` stays; `autoSkip` keys override it per segment, credits default off — older apps keep working — Claude.
- 2026-11-28 — "Original" audio uses TMDB `original_language` stored in `items.extra` (no schema change); unknown → the file's default track — Claude.
- 2026-11-28 — Phase PRs are stacked: each targets the previous phase's branch until that one merges — keeps each PR's diff to its own phase — Claude.
- 2026-11-28 — Trakt / SIMKL imports only add (watched, resume, My List, rating where unset) and never echo back — a sync can never lose or duplicate someone's data — Claude.
- 2026-11-28 — MDBList list rows are admin Home rows (Branding), not per-profile pins — same model as every other Home row; viewers can still hide them in Customize Home — Claude.
- 2026-11-28 — Rating posters are proxied through the server's image cache — the poster service's key would otherwise be visible to every viewer — Claude.
- 2026-11-28 — Episode ratings: IMDb via OMDb when the admin enabled OMDb, else TMDB — no new outside service; IMDb has no public API — Claude.
- 2026-11-28 — Trakt pull and push are separate opt-in switches, off for existing and new accounts; SIMKL sync is on once a viewer connects (connecting SIMKL is asking for sync) — PRIVACY.md consent wording — Claude.
- 2026-11-28 — Mobile adds expo-brightness and expo-screen-orientation (first-party Expo) for the brightness swipe and rotation lock; volume uses the player's own volume (no extra package) — Claude.
- 2026-11-28 — Picture mode is per device (localStorage on web), not a profile preference — a TV and a laptop want different ones — Claude.
- 2026-11-28 — Watch-together drift is corrected with a ±5 % rate change, seeking only beyond 2.5 s — invisible to viewers, no rebuffering — Claude.
- 2026-11-28 — External players get subtitle files (MX / Just Player / mpv "subs" extras, VLC "subtitles_location"); skip markers are not sent — no common intent extra exists for them — Claude.
- 2026-11-28 — External sources are a per-user admin switch, off by default, never on Kids profiles; Vibe ships no sources (example plugins come unconfigured) — keeps Vibe a library server; owner's plan made BYOS plugin-only — owner + Claude.
- 2026-11-28 — Streams reach clients as user-bound opaque tokens and play through the server's proxy — provider keys, debrid links and LAN addresses never leave the server; SSRF guard by default — Claude.
- 2026-11-28 — Stream auto-play "regex" is plain-text keywords — a user-supplied RegExp could hang the server (catastrophic backtracking) — Claude.
- 2026-11-28 — Not included: built-in torrent / Usenet engines and an on-device JS scraper runtime — they'd add big outside services and legal exposure; the plugin API covers the use case — Claude.
- 2026-11-28 — Phase 5 starts the native engine (owner) as an opt-in Android module beside expo-video; libmpv (GPL-3.0, like the FFmpeg decoder already bundled) is in builds by default, VIBE_MPV=0 leaves it out; iOS waits for an LGPL MPVKit build — owner + Claude.
- 2026-11-28 — Display matching: resolution matching off by default, "switch back after playback" by default — some TVs blank for seconds on every change — Claude.
- 2026-11-28 — In-app Android updates hand the APK to Android's installer via the download (no REQUEST_INSTALL_PACKAGES permission) and only for sideloaded builds; APKs are attached to releases only with a stable signing key (repository secrets: owner) — Claude.
- 2026-11-28 — iPhone sideloading uses unsigned IPAs for AltStore / SideStore (they sign on device) — no Apple developer account needed for that channel — Claude.
- 2026-11-28 — New-episode alerts are local notifications planned from the calendar, not a push service — no outside service, works with any self-hosted server — Claude.
- 2026-11-28 — Deferred: iOS Live Activities (needs a widget extension target) and the alternate app icon picker (native on both platforms) — larger native work, lower value than the rest of the phase — Claude.
- 2026-11-29 — Interface translations use Vibe's own small translator (shared/src/i18n.ts, synced like playerPrefs.ts) instead of i18next — no new dependency in web, TV or the phone app, one catalogue format everywhere, Intl.PluralRules for plurals — Claude.
- 2026-11-29 — The interface language is a profile preference (follows the viewer across devices), defaulting to the device's language; dates and times use the device's regional variant of that language — Claude.
- 2026-11-29 — Romanian is the first second language; strings are moved to catalogues screen by screen, English stays the fallback so an untranslated screen still works — owner + Claude.
- 2026-11-29 — Smart subtitles follow the owner's rule: the preferred subtitle language comes on for every title (then the second language, then English); with the language set to None, English subtitles come on only for non-English audio, otherwise just forced subtitles. Same logic in web, TV/phone (shared playerPrefs.ts) and Roku — owner + Claude.
