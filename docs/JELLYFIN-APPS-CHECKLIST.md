# Jellyfin apps: device checklist

What to check by hand on real devices before calling a Jellyfin apps release done. The automated checks
(`scripts/jellyfin-smoke.mjs` against a dev server, and `scripts/jellyfin-web-check.cjs` in headless Chromium)
cover the server's answers; they cannot run the apps themselves, the apps' scripts injected into the website, a
receiver's passthrough, or a TV remote. This list does.

How to use it:

- Set up a server as the full pass does: a movies library (one film with markers and scrub previews, one MKV with an
  E-AC-3 track that is not the default), a TV show, a music album with lyrics on one song, a Live TV source with a
  guide, Jellyfin apps on, the website installed. Add a normal user and a Kids profile.
- Each line is a thing to do and what should happen. Tick it when it does; when it does not, note the app version
  and what happened in the PR.
- Fill in the **Checked on** table at the end. Until the device rows are filled in, the Help Centre article and
  the docs say the apps are "made for" or "should work" with Vibe, never "tested"; once they are, a follow-up
  commit changes that wording to match.

Automated, for each release:

```sh
node scripts/jellyfin-smoke.mjs http://127.0.0.1:8484 <admin> <password>
node scripts/jellyfin-smoke.mjs http://127.0.0.1:8484 <user> <password> --hidden "<a title this user may not see>"
node scripts/jellyfin-smoke.mjs http://127.0.0.1:8484 <profile> unused --token <its Quick Connect token> --hidden "<title>"
NODE_PATH=$(npm root -g) node scripts/jellyfin-web-check.cjs http://127.0.0.1:8484 <admin> <password> --admin
```

## Every app

Jellyfin for Android TV, Jellyfin for Android, Jellyfin Mobile for iOS, Swiftfin, Findroid, Streamyfin, Infuse, and
the website in Chrome and Firefox.

- [ ] Add the server as `https://<host>/jellyfin`: it is found and its name shows.
- [ ] Add the server as `http://<lan-ip>:8484/jellyfin`: the same.
- [ ] Sign in with a user name and password: the Home screen opens.
- [ ] Sign in a Kids profile by Quick Connect (approve the code on Vibe's **Link a device** page, choosing the
      profile): the app signs in as that profile.
- [ ] The Home rows Continue Watching, Next Up and Latest show what Vibe shows for the same user.
- [ ] A film plays by direct play; with a lower quality setting in the app it plays transcoded.
- [ ] A film started in a Vibe app resumes at the same point in this app, and the reverse.
- [ ] Mark a film watched and favourite it: Vibe shows it watched and in the favourites.
- [ ] Switch the audio track and turn subtitles on during playback: both change.
- [ ] Search finds a film, an actor and, where the app has a channels row, a Live TV channel.
- [ ] After a play, Vibe's history shows exactly one row for it.

## Jellyfin for Android TV

- [ ] LAN discovery finds the server without typing its address.
- [ ] A film with markers shows **Skip intro** during the intro and **Skip credits** during the credits, and each
      jumps past it.
- [ ] Seeking shows scrub thumbnails (trickplay) on a film that has them.
- [ ] An MKV with a non-default E-AC-3 track, chosen in the player, reaches the receiver as passthrough (the
      receiver shows Dolby Digital Plus).
- [ ] At the end of an episode the next one starts (auto-next).

Music:

- [ ] The music library's rows show: Latest albums, Last played, Favourites, Playlists.
- [ ] The Albums, Album artists, Artists and Genres grids load.
- [ ] An album opens with its songs in disc/track order, and **Play album** plays them in that order.
- [ ] **Open artist** from a song opens the artist.
- [ ] Instant mix from a song and from an album plays a mix.
- [ ] The lyrics button shows only on a song with lyrics, and synced lines scroll.
- [ ] A heart on a song puts it in Vibe's Liked Songs.
- [ ] After a song plays to the end, Vibe shows one history row and its play count goes up (and Last.fm or
      ListenBrainz gets the listen, if set up).
- [ ] A FLAC song direct-plays; with Vibe's transcode on and a codec the TV can't play, it plays through HLS.
- [ ] While a song plays, Vibe's now-playing shows that song, not the next one, and no history row appears for the
      next song before it starts. (If Android TV asks for the next song's PlaybackInfo ahead of time, the playing
      session is replaced: note it in the PR as a follow-up.)

Live TV:

- [ ] The Live TV row and section appear.
- [ ] The guide shows channel numbers, logos and the current programme.
- [ ] The channel order matches the Vibe app.
- [ ] Favouriting a channel in the guide shows it as a favourite in Vibe.
- [ ] A channel plays.
- [ ] Flipping channels with up and down on a single-tuner source works without "all tuners in use".
- [ ] A second TV asking for another channel on that full source shows the busy message.
- [ ] **Record** on a programme schedules it (Vibe's DVR page shows it); **Record series** makes a series rule.
- [ ] Cancelling the recording and the series rule works.
- [ ] A finished recording plays, resumes and can be deleted from its details page.
- [ ] The **Schedule** and **Series** rows list the timers.

## Jellyfin for Android and Jellyfin Mobile for iOS

Both show Jellyfin's website inside the app and play in a native player.

- [ ] The website loads, with no CSP errors in the WebView's console: `chrome://inspect` on a computer with the
      Android phone attached, Safari Web Inspector (Develop menu on a Mac) for the iPhone. Headless Chromium
      cannot run the apps' injected scripts, so this is the only check of them under the CSP.
- [ ] A film plays in the native player and reports its progress (Vibe's now-playing follows it).
- [ ] **Skip intro** appears on a film with markers (the website finds it through `HasSegments`).
- [ ] Scrub thumbnails show while seeking in the web player.
- [ ] The external-player option is a known limitation: it is not expected to work.

Music:

- [ ] The Music tabs load: Albums, Album artists, Artists, Playlists, Songs, Genres, Suggestions.
- [ ] Play an album: next and previous track and seeking work.
- [ ] Vibe's history shows one row per track played, never two.
- [ ] The lyrics page shows the song's lyrics.
- [ ] **Add to playlist** offers only your own playlists.
- [ ] Make a playlist, reorder it by dragging, remove a song, delete the playlist.
- [ ] Liked Songs appears and can't be edited.
- [ ] Instant mix plays a mix.

Live TV:

- [ ] The Live TV tabs load: Programs, Guide, Channels, Recordings, Schedule, Series.
- [ ] A channel plays in the native player.
- [ ] **Record** and **Record series** work.
- [ ] The series editor's padding and "new episodes only" save.
- [ ] The Recordings tab shows a folder per series.
- [ ] Deleting a recording works.

Android Auto (through Jellyfin for Android):

- [ ] Browse music in the car view (or the Desktop Head Unit), play a song: Vibe's history shows one row.

## Swiftfin

- [ ] Sign in, browse, play and resume a film.
- [ ] On Apple TV, an MKV with E-AC-3 plays and the receiver shows Dolby Digital Plus.
- [ ] **Skip intro** shows on a film with markers (if this build of Swiftfin has media segments).
- [ ] A music library opens and lists albums without an error (no music playback is expected).
- [ ] Live TV channels and programme rows load (Swiftfin's programme queries send all five type flags).
- [ ] A channel plays.
- [ ] Leaving the player frees the tuner within a few seconds (check Vibe's now-playing).

## Findroid, Streamyfin, Infuse

- [ ] Each: sign in, browse, play a film, and the watched state shows in Vibe.
- [ ] Findroid: a music library opens and lists albums without an error (no music playback is expected).
- [ ] Streamyfin: play an album; Vibe's history and play count update.
- [ ] Infuse: it lists the libraries (through `/Users/{id}/Items`) and plays a film.

## Browser

Jellyfin's website at `/jellyfin/web/`, in Chrome and in Firefox (Firefox plays HLS through hls.js).

- [ ] Everything in the phone apps' list above that is not about the native player.
- [ ] Sign in, browse, open Collections, play a film with subtitles.
- [ ] User settings save and are still there after a reload.
- [ ] Filters (genre, year, rating, studio) in a movie library narrow the list.
- [ ] As an admin, the dashboard opens read-only, and changes say "Manage this in Vibe".
- [ ] As an admin, the Live TV admin pages open empty, and saving a tuner or guide provider says "Manage this in
      Vibe".

## Access

- [ ] A Kids profile signed in by Quick Connect sees no hidden library, nothing above its rating and no blocked tag,
      in lists, search, filters and instant mix.
- [ ] The same profile sees no blocked-genre album, no explicit song (with hide explicit on) and no song outside its
      libraries, in lists, instant mix, playlists or search.
- [ ] The same profile sees no Live TV unless **Kids profiles can watch Live TV** is on (Admin → Users).
- [ ] A user without Live TV sees no Live TV anywhere.
- [ ] A user without DVR permission can watch Live TV but sees no Record buttons.
- [ ] Outside a viewing schedule nothing plays (a film, a song or a channel won't start), and a channel already
      playing stops at the end of the window.
- [ ] A stream limit of 1 refuses a second device's film or song while one plays.
- [ ] An IPTV channel never shows the provider's address in the app's playback info (Android TV: the playback info
      overlay; the website: the PlaybackInfo response in the console).

## Off switch

- [ ] Turning Jellyfin apps off makes every app lose the server (404).
- [ ] Turning it back on reconnects every app without signing in again.

## Offline copy

- [ ] On a server with no internet, upload `jellyfin_12.4.tar.gz` from **Admin → Jellyfin apps**: the page reaches
      Ready and the phone apps load the website.
- [ ] Or put the file at the path the page shows (`<data>/jellyfin_12.4.tar.gz`) and press **Use this file**: the
      same.

## Checked on

The first rows were checked in a cloud environment for the stage 5 PR (no real devices there). The device rows are
for the owner to fill in.

| App | Version | Device | Date | By | Result |
| --- | --- | --- | --- | --- | --- |
| `jellyfin-smoke.mjs` as an admin (Android TV requests) | Vibe 1.0.50 | dev server, cloud | 2026-12-21 | automated | PASS, every step (9a to 9i) |
| `jellyfin-smoke.mjs` as a user without Live TV, `--hidden` | Vibe 1.0.50 | dev server, cloud | 2026-12-21 | automated | PASS; SKIP 8a-8j, 9i |
| `jellyfin-smoke.mjs` as a Kids profile, `--token`, `--hidden` | Vibe 1.0.50 | dev server, cloud | 2026-12-21 | automated | PASS; SKIP 2a, 7a-7h, 8a-8j, 9i |
| `jellyfin-web-check.cjs` as an admin and as a user | website 12.4.0 | headless Chromium, cloud | 2026-12-21 | automated | PASS, no CSP errors |
| Jellyfin for Android TV | | | | | |
| Jellyfin for Android | | | | | |
| Jellyfin for Android, Android Auto | | | | | |
| Jellyfin Mobile for iOS | | | | | |
| Swiftfin (iPhone) | | | | | |
| Swiftfin (Apple TV) | | | | | |
| Findroid | | | | | |
| Streamyfin | | | | | |
| Infuse | | | | | |
| Website in Chrome | | | | | |
| Website in Firefox | | | | | |
