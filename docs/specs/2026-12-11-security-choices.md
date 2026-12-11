# Four security choices (owner, 2026-12-11)

From the QA and security pass (docs/qa/2026-12-10-qa-and-security.md, F1, F8, F9, F10, D2). The owner picked the
recommended option for each. Logins and permissions: built as four separate parts, one fresh review over all four.

## 1. Kids profile → a profile without a PIN (F1)
- Switching from a kids profile to a profile that has no PIN and is not a kids profile asks for the account owner's
  password. A PIN, when the target has one, works as before. Kids → kids needs nothing.
- Wrong passwords count against the owner's "confirm with your password" lockout (5 → 15 minutes).
- An owner with no password (single sign-on only) can't be reached that way: the answer says to set a PIN.
- Web and phone app: the PIN pad's place shows a password field.

Checks
- A kids profile switching to its owner with no PIN set gets "Enter the account owner's password"; the right password
  switches, a wrong one is refused, the sixth try in 15 minutes is locked.
- A kids profile switching to another kids profile, or to a profile with a PIN (with the PIN), works as before.

## 2. Token in a web address, and other websites (F8, F9)
- A token in the address (`?token=`), whatever kind, counts as a media token: it only reads (GET/HEAD), is never an
  administrator, can't change the account, and gets no JSON answer (media, images, subtitles, playlists and downloads
  only). Tokens in headers are unchanged.
- Other websites: full access (with credentials) only for this server's own address, its Public URL and the websites
  listed in Admin → Network → Other websites. Every other site can read only `/system/info` (the TV apps' server
  check), media requested with a token in the address (Cast and other players) and the Subsonic API (`/rest/`: web
  music players sign each call themselves, so nothing of a browser session is exposed).
- Kept for now: the WebSocket still accepts a session token in the address. The apps moved to one-time tickets in
  1.0.11 (2026-12-09); older installed apps would lose remote control and live updates. Removal is in the backlog.
- Changed in 1.0.24 (docs/specs/2026-12-11-security-1.0.24.md): a media token in a header is media-only too, and the
  WebSocket takes one-time tickets only.

Checks
- A full session token in `?token=` streams a file, but `GET /auth/me?token=…` is refused (`url_token_media_only`),
  `POST …?token=…` is unauthorised and an administrator's session there is not an administrator.
- A page on another website gets no CORS answer for `/auth/me` or a sign-in preflight; it may read `/system/info`,
  token media and `/rest/`. The own address, the Public URL and a listed website get full CORS with credentials.
- Network settings saved before the list read as an empty list.

## 3. Sign-in lockout per account and address (F10)
- Five wrong passwords lock that account for the address they came from (as before). Wrong passwords no longer add up
  across addresses, so nobody can lock the real owner out from elsewhere. The per-address limit (10 tries) stays.
- Wrong two-step codes still add up across addresses (50 → 15 minutes): they need the right password first.
- PIN sign-in stays locked per profile (a 4-digit PIN has too few values for a per-address limit).

Checks
- 60 wrong passwords from 60 addresses: the owner still signs in from another address.
- 50 wrong two-step codes from many addresses lock the account.

## 4. Who sees recordings (D2)
- The DVR's "Recordings" library is marked (`libraries.dvr`). People without DVR permission don't see it anywhere
  (library list, browsing, search, Home's recordings row). Kids profiles never record, but the kids profiles of an
  account that may use the DVR see recordings within their rating limit (unrated ones hidden, as elsewhere).

Checks
- A user without DVR permission doesn't see the Recordings library or its items; one with it does.
- A kids profile of a DVR account sees a recording rated within its limit, not one above it; a kids profile of an
  account without DVR permission sees none.

## Out of scope
- `?api_key=` in the address (integrations rely on it): unchanged, in the backlog.
- Rating-limited profiles that aren't kids profiles: not asked for the owner's password (backlog).
