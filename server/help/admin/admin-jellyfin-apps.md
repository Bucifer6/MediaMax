---
title: Use Jellyfin apps with {{product}}
summary: Let people watch and listen in the official Jellyfin apps, signed in with their {{product}} account, until the {{product}} apps are in their stores.
section: admin
audience: admin
keywords: jellyfin, jellyfin apps, android tv, swiftfin, findroid, streamyfin, infuse, quick connect, jellyfin web, /jellyfin, 7359
related: admin-users, admin-network, admin-live-tv, apps-and-devices
order: 21
---

{{product}} can answer the official Jellyfin apps, so people can watch and listen on a TV or phone with their {{product}} account until the {{product}} apps are in their stores.

## Turn it on {#turn-on}

Open **Admin → Jellyfin apps** and switch on **Allow Jellyfin apps**.

- It is off by default.
- Turning it on or off is recorded in **Admin → Activity**.
- While it is off, the address answers nothing and the apps can't connect. Turn it back on and apps that were signed in carry on where they were.

## The address {#address}

Give people the address shown under **Server address** on the page. It ends in `/jellyfin`, for example `https://media.example.com/jellyfin` or `http://192.168.1.20:8484/jellyfin`.

- Apps on the same home network can also find the server by themselves (UDP port 7359, only while the switch is on).
- Away from home, the apps follow the same remote-access rules as {{product}}: see [Network & HTTPS](help:admin-network).

## Which apps {#apps}

Made for:

- Jellyfin for Android TV (also on Fire TV)
- Jellyfin for Android
- Jellyfin Mobile for iPhone and iPad
- Swiftfin

Should also work: Findroid, Streamyfin, Infuse, and Jellyfin's website in a browser at `/jellyfin/web`.

Emby apps are not supported.

## Jellyfin's website and the phone apps {#website}

The official Android and iPhone apps load Jellyfin's website from the server. {{product}} downloads it once from Jellyfin's site when you turn the switch on (about 285 MB to download, about 58 MB kept) and checks it before using it. Under **Jellyfin's website** the page shows the progress, Ready, or the error with **Try again**.

A server without internet:

1. Download `jellyfin_12.4.tar.gz` on another computer.
2. On the page, choose **Upload the file**, or put the file, with exactly that name, in {{product}}'s data folder (the page shows the full path) and choose **Use this file**.

{{product}} reads only that one file and checks it the same way. Jellyfin's website is never shipped with {{product}}, because of Jellyfin's licence.

## Signing in {#sign-in}

- People sign in with their {{product}} user name and password.
- **Quick Connect**: the app shows a code; approve it on `/link` in a {{product}} app or browser that is already signed in, and choose the profile there.
- Profiles, accounts with two-step sign-in and single sign-on accounts can only use Quick Connect.
- Quick Connect needs **Link codes** switched on in **Admin → Branding studio**.
- Signed-in Jellyfin apps appear in the person's devices and under **Signed-in Jellyfin apps** on the page. Signing a device out there signs the app out.

## What people get {#what-works}

- Films, series, collections, Continue Watching and Next Up, search, genres and people.
- Watched status, resume points and favourites, shared with the {{product}} apps.
- Direct play or {{product}}'s own transcoding, with a choice of audio and subtitles.
- Skip intro and skip credits buttons where {{product}} has markers.
- Seek-bar previews when trickplay is on in **Admin → Server settings → Trickplay** and has been generated.
- Music: albums, artists, playlists, Instant Mix from {{product}}'s radio, and lyrics.
- Live TV for people allowed Live TV: channels in each person's order, the guide, recordings and scheduling. Only people allowed to record can record.

Every user's library access, parental limits, blocked tags, viewing schedule, stream limits and transcode permission apply exactly as in {{product}}.

## Not supported {#not-supported}

- Managing the server from a Jellyfin app or Jellyfin's dashboard: it shows read-only pages and "Manage this in {{product}}".
- SyncPlay.
- Controlling another device ("Play on").
- Downloads and offline sync in the Jellyfin apps.
- The "external player" option of Jellyfin for Android.
- Jellyfin's metadata editor, subtitle search, plugins and lyric editing.
- Changing passwords or pictures.
