---
title: Users, permissions, invites and profiles
summary: Add users, invite people with a link, set what each account can do, and manage profiles and kids profiles.
section: admin
audience: admin
keywords: users, add user, invite, invite link, permissions, library access, rating limit, blocked tags, allowed tags, viewing schedule, access schedule, parental controls, kids, profiles, streams, transcoding, home only, downloads, live tv, dvr, request manager, disable, two-factor reset, sso, oidc
related: profiles, admin-requests, admin-setup
order: 3
---

## Adding people

- **Add user** (**Admin → Users**): create an account yourself and give the person the password.
- **Invites** (**Admin → Invites → New invite**): create a link they open to make their own account. Choose what **New users get**, how long the link works (**Expires after**: 1, 7, 30 or 90 days, or never) and **Max uses**. Then **Copy link** and send it.
- **Single sign-on (SSO)**: **Admin → Server settings → SSO** lets people sign in with your OpenID Connect provider (Authentik, Authelia, Keycloak…).

## Permissions

Open a user in **Admin → Users** to set:

| Setting | Effect |
|---|---|
| **Administrator** | Full access to server settings, users and branding. |
| **Library access** | Which libraries the user sees. |
| **Maximum content rating** | Titles rated above this are hidden. **Hide unrated titles** hides titles with no rating. |
| **Live TV**, **DVR recording**, **Downloads** | Turn each feature on or off. |
| **Allow transcoding** | When off, only direct play is allowed. |
| **Allow streaming outside the home network** | When off, the account only works at home. |
| **Max simultaneous streams** | Empty for unlimited. Shared by all the account's profiles. |
| **Request permissions** and quota | Per type (movies, shows, 4K, music, books): *No*, *Request* or *Auto* (auto-approve). |
| **Manage requests** | Approve and decline everyone's requests without being an admin. |
| **Disabled** | Blocks sign-in and revokes access. |

Select several users to **Bulk edit** them, and use **Default permissions** for new accounts. The **More** menu has **Reset two-factor** for someone who lost their authenticator.

## Parental controls

Besides the rating limit, a user's **Parental controls** (open them in **Admin → Users**; a profile has its own, set by the admin or by the account owner in **Settings → Profiles**) are:

- **Blocked tags**: titles with any of these tags are hidden everywhere (browsing, search, Home, their own page) and never play. A show's or album's tags count for its seasons, episodes and songs.
- **Allowed tags**: once you add any, the user only sees titles with at least one of them (or whose show or album has one). Collections and playlists stay, showing only what is allowed.
- **Viewing schedule**: the days and times when playback may start, in the server's time. Outside every time window the user can still sign in and browse, but anything they try to play is refused with *Watching is not allowed at this time*, and a stream that is already playing stops within a minute of the window ending. No time windows means any time. A window past midnight is two windows (for example 18:00 to 24:00, then 00:00 to 01:00 the next day).

Tags are the genres shown on titles (Horror, Animation, Family…), matched whatever their case. Blocked tags win over allowed ones. Administrators are never limited by these settings.

## Profiles

Account owners add profiles themselves (**Settings → Profiles**). In **Admin → Users**, profiles are shown under their owner. **Profile settings** sets:

- **Profiles per account** (default 6) and whether profiles are allowed at all;
- **Default rating limit for kids profiles** whether new kids profiles hide unrated titles, and whether they **skip explicit music** (on by default: songs marked explicit are hidden and never play; each profile has its own **Skip explicit music** switch);
- **Kids profiles can watch Live TV** (channels have no age ratings, so it's off by default).

A profile never gets more than its owner: the stricter rating limit wins, library access is the owner's subset, and the owner's blocked tags, allowed tags and viewing schedule apply to the profile as well as its own.

## Passwordless profiles

**Admin → Server settings → General → Allow passwordless profiles** lets non-admin accounts without a password be opened from the profile picker, optionally with a PIN. Administrators always need a password.
