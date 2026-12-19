---
title: Liked Songs, shared playlists and Made for you
summary: Like songs with the heart, share a playlist with everyone on the server, and get Daily Mixes, Discover Weekly, New releases, genre mixes and charts made for you.
section: watching
audience: everyone
keywords: like, heart, liked songs, favourite, playlist, share, shared, public, private, rename, reorder, copy, made for you, daily mix, discover weekly, on repeat, new on, new releases, request, recommendations, spotify, newly added, genre mix, manele, latino, hip hop, charts, top 100, top worldwide, missing from this chart
related: music, dj-mode, requesting
order: 10
---

## Liking songs {#liked-songs}

Every song has a heart: in album and playlist lists, the music player, **Now Playing** and the queue. Press it to like the song; press it again to remove it.

Songs you like go into **Liked Songs**, a playlist {{product}} keeps for you. The song you liked last is at the top, and Liked Songs is always first in **Playlists**. You can't edit it by hand: like or unlike a song to change it. It is only ever visible to you.

Music apps that use Subsonic see the same likes as starred songs.

## Your playlists and sharing {#sharing}

New playlists are private: only you can see them, and admins can't either.

To share one, open it and turn on **Share with everyone**. Everyone on this server can then find it under **Playlists → Shared by others**, play it, shuffle it, download it and start a radio from it, but only you can change it. Turn the switch off to make it private again. Liked Songs and the playlists made for you can't be shared.

On your own playlists you can also:

- **Rename** the playlist and change its description (in the playlist's menu).
- Reorder songs: drag them by the handle, or use **Move up** and **Move down** in a song's menu (on a TV, use the menu).
- **Save a copy**: makes your own private copy. This works on shared playlists and on the ones made for you too.

The **Playlists** page shows **Your playlists**, **Made for you** and **Shared by others**.

Playlists are kept apart by what they hold: **Music**, **Podcasts**, **Audiobooks** and **Other media** (movies, shows and videos), each with its own tab on the **Playlists** page (and its own row in the app's **Library**). A playlist holds one kind: **Add to playlist** only offers playlists of the same kind as what you're adding, and a new playlist takes that kind. Music apps that use Subsonic only see your music playlists. Playlists you made before this keep the kind most of their contents have.

In a shared playlist you only see the songs you're allowed to play: library access, age ratings and an admin's DJ restrictions (Kids profiles, for example) still apply.

## Made for you {#made-for-you}

{{product}} makes playlists just for you from what you play and like. They are private, read-only (press **Save a copy** to keep one), and they appear in the **Made for you** row on **Home**, on the music library page, and under **Playlists**.

| Playlist | What's in it | Refreshed |
|---|---|---|
| **Daily Mix 1–4** | Up to four mixes, each around a group of artists you play, with songs you know and some you haven't heard | Every day |
| **On Repeat** | The songs you've played most in the last 30 days | Every day |
| **Discover Weekly** | 30 songs from the library you've never played, picked for your taste | Mondays |
| **Newly added** | Songs added to the library in the last 7 days, the ones you're likely to enjoy first | Fridays |
| **New releases** | Songs released in the last 90 days that are in the library | Fridays |
| **Genre mixes** (such as **Latino Mix**, **Hip Hop & Rap Mix**, **Manele Mix**, **Romanian Mix**) | 50 songs of one kind of music or from one region | Mondays |
| **Top 100 USA**, **Top 100 UK**, **Top 100 Romania**, **Top Worldwide** | The songs of that chart that are in the library, in chart order | Fridays |

They are refreshed shortly after 04:00 server time on those days, and your first ones are made within about an hour of you starting to play music. Each refresh replaces the songs but keeps the same playlist, so links and downloads keep working. Songs an admin's DJ restrictions don't allow you are never included.

If you're new to music here and haven't liked any songs yet, there's nothing to go on, so your **Daily Mixes** and **Discover Weekly** start out as new music instead: songs newly released and newly added to the library come first, grouped by kind of music. Once you've listened enough (see below), they're made from your taste the next time they're refreshed. These first playlists are made within about an hour of you using {{product}}, even before you play anything.

If you only play a little music, some playlists aren't made yet. The **Made for you** row then says what's missing, for example *"Play more music to get Daily Mixes"*. Roughly: On Repeat needs 10 plays of at least 5 different songs in the last 30 days, Daily Mixes need at least 3 artists you've played 3 times each, and Discover Weekly needs 20 plays in the last 90 days. Plays shorter than 30 seconds don't count. A small library may also not have enough songs for some of them.

An admin can hide the **Made for you** row in **Admin → Branding studio → Home rows**.

Daily Mixes and Discover Weekly never include Christmas songs. From 1 December to 6 January, a **Christmas Mix** also appears in **Made for you**, with Christmas songs you know and love; it is removed after 6 January.

## New releases and Newly added {#new-releases}

**New releases** holds songs that came out in the last 90 days. The date comes from the song's tags: a full release date counts as it is (a date in the future counts as today), and a year with no date counts only for the current year. A song from a reissue of an older album, whose track is marked with an older year, is left out. **Newly added** holds songs that arrived in the library in the last 7 days; it never reaches back further to fill up. Both are ordered with the songs you're most likely to enjoy first, and a list with fewer than 5 songs is hidden until there are enough.

## New releases to request {#new-releases-to-request}

When there is something new, a **New releases to request** card in **Made for you** opens a list of new albums, EPs and singles from the last four weeks by artists you listen to (played at least 3 times or liked in the last six months) that the server doesn't have yet. The list comes from MusicBrainz and is refreshed on Fridays.

If you can request music, each release has a **Request** button. Its status then shows as **Requested**, **In Lidarr** and finally **Available** once the album has arrived. A release that's added to the library without a request stays on the list until the next Friday refresh. See [Requesting movies, shows, music and books](help:requesting).

## Genre and region mixes {#genre-mixes}

Every Monday you get mixes of 50 songs, each in one kind of music: **Latino Mix**, **Hip Hop & Rap Mix**, **Manele Mix**, **Romanian Mix**, and a mix for each big genre (Rock, Pop, Electronic and so on) that has at least 100 songs in the library. You see up to 8, the ones you play most first. **Manele Mix** and **Romanian Mix** are always offered when there are at least 30 songs for you to hear; any other mix needs that many too. Your favourites and most-played songs fill at most a third of a mix, and no artist has more than 3 songs in it. The region mixes use each artist's country, which {{product}} looks up on MusicBrainz and fills in during the week.

## Charts {#charts}

On Fridays {{product}} fetches the current charts, **Top 100 USA**, **Top 100 UK**, **Top 100 Romania** and **Top Worldwide**, and makes a playlist of the songs of each chart that are in the library, in chart order. Country charts come from Apple's public Top 100 list and **Top Worldwide** from Deezer's chart. A chart is hidden when fewer than 10 of its songs are in the library or playable for you, and if a chart can't be fetched, last week's stays.

Under a chart, **Missing from this chart** lists the songs the library doesn't have. If you can request music, press **Request** next to one (it asks for the song's album) or **Request all**; the status then follows the same steps as above. This works on the phone and on the web. An admin chooses the countries (up to 6) in **Admin → Server settings → Metadata → Music identification → Charts**.

## In the apps {#apps}

Playlists shared with you, Liked Songs and radio over your whole library already work in the current phone and TV app. Update the app to get the hearts, the **Made for you** row, New releases and the buttons to share, rename, reorder and copy playlists. In the app, these are in the playlist's actions menu, and the playlists are in the **Library** tab.

Subsonic music apps see shared playlists as public playlists, with their owner; private playlists stay visible to their owner only.

The genre mixes, charts and the **Missing from this chart** list appear in the web app as well.
