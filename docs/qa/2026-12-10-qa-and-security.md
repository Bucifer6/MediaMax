# QA and security pass — 2026-12-10

Branch `claude/trusting-gauss-ul2rev` (PR Bucifer6/MediaMax#187), on top of the server clean-up and speed work.

## What was tested, and how

Eight testers worked in parallel. Each one had its own copy of the server, with sample movies, shows, music, audiobooks,
podcasts and live TV, three accounts (admin, alice: an ordinary user, Kiddo: a kids profile rated PG), and a real browser
(Playwright) at desktop (1440×900) and phone (390×844) sizes. Every button on every page in their area was pressed, with
good input, empty input, very long input, script tags, emoji and right-to-left text, as each role.

| Tester | Area | Findings |
|---|---|---|
| players | video, music, audiobook and podcast players, mini player, Now Playing, queue, sleep timer, Marathon | 30 |
| devices | Live TV, TV guide, DVR, TV-remote mode, phone layouts, other languages | 18 |
| account | sign-in, 2FA, PIN, profiles, settings, devices, history import, setup wizard, pairing | 22 |
| browse | Home, libraries, item pages, search, palette, playlists, collections, calendar, Wrapped, kids filtering | 19 |
| admin A (AA) | overview, tasks, libraries, storage, users, invites, devices, all 20 settings tabs | 30 |
| admin B (B) | Live TV sources, guide, branding, network, remote access, smart home, AI, plugins | 20 |
| source review (SC) | the code, for security mistakes | 3 + 2 minor |
| access control (F) | 543 of 548 API routes called as admin, user, kids profile and signed out | 13 |

Roughly 160 findings in all, 5 of them High.

## Results in short

- **Nobody can see more than they should.** Every admin route refused alice and the kids profile, and the kids profile never
  saw an R, TV-MA, unrated or PG-13 title anywhere (Home, libraries, search, palette, calendar, playlists, Roulette, Match,
  Wrapped, direct links, API). Four smaller leaks were found and fixed: Movie Match showing matched posters to a later
  joiner, shared playlists carrying a member's backdrop, "recently added" on the now-playing status, and library folder
  paths shown to non-admins.
- **No crashes.** The server log had no stack traces; the few 500 errors (bad numbers, broken archives, wrong-typed JSON,
  a stray `%` in a plugin address) now answer 400 with a reason.
- **All 5 High findings are fixed** (the server ones with a test each, the screen ones checked in a real browser):
  - Cancelling a recording between two parts deleted everything recorded (D1).
  - The current-password check (change password, delete account) had no limit on guesses (A1).
  - Smart home settings threw away your typing every 5 seconds (B1).
  - On item pages the rating panel was drawn under the page; on phones a tap on a star opened a cast member (R1).
  - In Add / Edit library, the folder browser's Go saved the library (and unsaved edits) behind it (AA1).
- **Every Medium finding is fixed** except the five listed under "Still open" and the owner questions below.

## What was fixed

Security and accounts
- Current password and 2FA code checks: 5 wrong tries, then locked like sign-in; recovery codes now turn 2FA off; an
  ordinary two-step sign-in no longer counts against the network's sign-in limit (A1–A4).
- Movie Match, shared playlist art, damaged-report takeover, now-playing "recently added", library paths (SC1–SC3, F2, F4).
- Branding uploads are checked by content (a web page renamed logo.png is refused); the public URL, plugin repositories and
  webhook addresses must be web addresses; webhooks can't hold a password in the address (B3, B7, AA6).
- Failed connections say why ("connection refused", "host not found") and never repeat the address, which may hold a
  password (AA6, F11).
- Typing next to a masked key ("••••") no longer saves "••••abc" (AA7).
- Single sign-on that can't reach its provider, or is opened from another address, returns to the sign-in page with the
  reason instead of a raw error page (AA5).

Players
- Sleep menu on screen; Escape closes only the menu; menus sit above the end-of-film panel (P1, P3, P4, P11).
- The last track or audiobook part is marked played; Watch again plays; the play/pause flash was the wrong way round
  (P2, P7, P15).
- Shuffle: the album Shuffle button turns shuffle on, and turning it off puts Up next back in order; Clear keeps the
  current track playing (P6, P8, P12).
- Phone mini player shows the title; translated labels; seek bar has a name for screen readers (P5, P21, P23).

Pages and admin
- Track pages laid out properly; Wrapped story words spaced; Home with every row hidden keeps Customize (R2–R4).
- Edit metadata refuses impossible years and ratings (R5); long text without spaces no longer makes pages scroll
  sideways (R6, A7, D3, P27).
- Menus work with the arrow keys and give focus back on Escape; Escape in a dialog opened from a dialog closes only that
  one (R7, AA15).
- Phone carousel dots no longer cover the bell and avatar (R8).
- Admin tasks and library scans no longer stick on "Running…"; history import no longer sticks on "Reading…" (AA2, AA3, A5).
- Bulk "Edit permissions" changes only what you changed (AA4); "Copied" shows only when something was copied (AA8).
- Dates follow the interface language; Live TV counts and the phone users table translated; HTML entities shown as text fixed; Caddy snippet port (D6, D7 in part, B2, B15).
- TV guide: Back closes the programme panel; a file that isn't a guide is an error (D4, B10).
- whisper.cpp download explains why there is nothing to download on Linux (B9); a cleared server name resets; empty
  library names are refused; display names stop at 40 characters (AA14, AA21, A6).
- Command palette: no repeated headings, and it stops asking TMDB for people when there is no TMDB key (R9, R10).

## Owner decisions (not changed)

1. A kids profile can switch to its owner's account with no PIN when the owner has none set (F1).
2. A full session token is accepted in `?token=` on every route, and CORS answers any website with credentials (F8, F9).
   Narrowing these may break older apps and integrations.
3. Sign-in lockout is per account: about 50 addresses guessing can lock the admin out for 15 minutes (F10).
4. DVR recordings are visible to every user, including those without DVR permission and kids profiles (D2).

## Still open

The Medium findings deliberately left are in docs/backlog.md: TV-remote focus (D5), server messages in English only (A8),
"Refreshed just now" after a failed refresh (B6), unsaved-changes prompts (B13), the plugin catalog (B14), and the parts
of B5 ("fetch failed" from Live TV sources and a few other services) and D7 (some untranslated text) not done yet. All
remaining Lows are listed there too.

## Not tested

Real TMDB, Trakt, OpenAI, Spotify/Tidal sign-in, real *arr / Emby / Jellyfin / Plex / SSO servers, cast and DLNA
devices, real TV hardware (the TV mode was driven in a desktop browser), GPU transcoding.

## How the fixes were checked

- Every server fix has a test that fails without it (the fix was undone and the test run again).
- Full server suite: 1,531 tests, 0 failures (6 skipped, as before). Web tests: 243 passing. Type checks clean.
- The rebuilt server and web app were run again and the UI fixes checked in a real browser at desktop and phone sizes:
  rating panel, track page, menu keys, phone Home, folder browser, admin tasks, sleep menu, shuffle, queue, phone layouts.
- GitHub's code scanner (CodeQL) flagged two things in the fixes: the SSO error redirect used an address from the request,
  and the SVG upload check could be slowed by a crafted file. Both fixed, with their tests still passing.
- A fresh reviewer (no chat history) read every fix: no Blockers. Fixed from it: the TV remote's Back in the player's
  menus lost focus and the next Back left the player (caused by the Escape fix; checked in a browser in TV mode, failing
  before and passing after); Illustrator SVG logos were refused; one old saved value blocked saving every settings tab;
  phone apps lost the SSO error; plus small ones (bad settings input gave 500, a recovery-code log line, people search
  stayed off, Shuffle all on a podcast, names cut mid-emoji). The rest is in docs/backlog.md.
