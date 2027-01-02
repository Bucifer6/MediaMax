---
title: What's new in {{product}} {{version}}
version: 1.0.69
---

**Vibe Worker: a second PC helps with your films · 1.0.69**

- **Do films stop to load because the PC or NAS that Vibe runs on is too slow? Another PC at home can help now.** When a device can't play a film as it is, Vibe converts it, and that is hard work. With the new program **Vibe Worker**, a PC with Windows 10 or 11 can do it instead, with or without a graphics card. It keeps no copy of your films.
- **No second PC?** Then there is nothing to do for you. Your server now answers PCs at home that look for it.
- **How to add a PC.** On that PC, open Vibe in a browser as an admin and go to **Admin → Server settings → Transcoding → Other computers**. Under **Add another computer**, download Vibe Worker and install it. If Windows warns about an unknown publisher, press **More info**, then **Run anyway**. On the page that opens, press **Get started**, then **Connect**: it shows a code. Press **Approve** under **Admin → Overview** if the code there is the same. Server not found, as often with Docker? Press **Type the address**. The help article *Let other computers help* has every step.
- **It stays out of the way.** What you do on that PC comes first. If you like, it helps only while nobody uses the PC. On battery it takes no new films, and **Pause** gives it a rest.
- **It updates with your server,** once it isn't converting a film. If automatic updates are off, press **Update** beside the PC.
- **Is your server a Windows PC?** Setup adds a firewall rule so that other PCs at home can find it. It also warns when other people could change the folder Vibe is installed in, and names a safer one.
- **Phone app 1.0.56** shows a PC that asks to help. You can approve it there, and add and update PCs.
- **Good to know.** With *Smart App Control* on, Windows can refuse Vibe Worker. A PC that is asleep can't help. If a PC drops out while it converts a film, the film can stop for a moment, on an iPhone, iPad or Apple TV for up to 30 seconds. In a Jellyfin app it may end with an error. Does a PC help by a command already? It goes on as before, but never run both there.
- **What we couldn't try.** Server and Vibe Worker always ran on the same computer, without a graphics card, never on two real PCs, and no film was tried on a real phone or TV. Notebooks on battery, PCs that sleep or restart during an update, and the first real update weren't tried either. If something goes wrong, set **Use it** to *Never* for that PC or uninstall Vibe Worker: your server then converts the films itself. And please tell us.

**Less memory after signing in · 1.0.68**

- **Vibe no longer holds on to memory after sign-ins.** This is about servers on Linux and in Docker. Each password or PIN that was checked could leave some memory in use until the server was restarted, up to about 1 GB over time. Now hardly any stays.
- **A new password or PIN counts at once.** A device that is just signing in with the old one is refused too.
- **Nothing to do for you.** Passwords, PINs and devices that are signed in stay as they are, and signing in is as quick as before.

**Films go to the computer that has the most to spare · 1.0.67**

- **This is for homes where more than one computer converts films.** With one server and no helpers, films are converted as before.
- **Vibe knows how fast each computer is.** It tests every computer that helps, with its graphics cards and its processor, and the network to it as well. After that it learns from the films. A new film goes to whoever does it best, and to a computer that is too slow for it only when none is fast enough.
- **A film that is too slow moves, if it can.** When a computer falls behind, a faster one goes on with the film. Not every film can change computers in the middle, for example many with surround sound or in HEVC: such a film stays where it is.
- **It works in Basic mode too.** Open **Admin → Server settings → Transcoding** and look for **Other computers** (it used to be called *Remote workers*). Under **Use it**, choose when each computer is to help: *Automatically*, *Only when the server is busy* or *Never*. In Basic mode a computer gets no films until you have chosen.
- **In Advanced mode your list decides, as before.** If you want Vibe to choose, set **Load balancing** to *Automatic*.
- **Pause** gives a computer a rest, for example while somebody plays a game on it. It gets no new films until you press **Go on**.
- **Max concurrent transcodes** now counts only what the server converts itself. When it is at that limit, other computers can still take films.
- **Update the other computers as well.** Older ones go on helping, but Vibe can't test how fast they are, and you can't pause them.
- **Phone app 1.0.55** shows the same: what each computer is doing, *Use it* and *Pause*.
- **What we couldn't try.** We tested with three programs on one Linux computer and a network that we made slow ourselves, not with real graphics cards or two real PCs. If films that one of your computers converts stutter, set that computer to *Never* and tell us.

**Subtitles soon after a skip · 1.0.66**

- **Skip far ahead and the subtitles are there within seconds.** This is about subtitles inside a big film that Vibe hasn't read to the end yet. Once such a film had played for a while, Vibe looked for new lines only every 10 seconds, so after a skip they could take 20 seconds or more. Now it looks as soon as you stop skipping: on Samsung, LG and Hisense TVs and in a browser. In our tests, the first subtitle came 2 to 7 seconds after the skip instead of 9 to 24.
- **Phone app 1.0.54** does the same, on phones and on Android TV, Fire TV and Apple TV. Subtitles that you turn on in the middle of a film also show within seconds there.
- **What we couldn't try.** We tested in Chrome, set up like a Samsung TV, and not on a TV or phone itself.

**Subtitles that show right away · 1.0.65**

- **Subtitles inside a film no longer take minutes to appear.** Vibe often held them back until it had read the whole film, and with a big file on a NAS that takes a while. Now each line shows as soon as Vibe has read it: on Samsung, LG and Hisense TVs, in a browser, and in the phone and TV apps.
- **Also when you resume.** When you go on with a film in the middle, Vibe reads the next 20 minutes from there first, instead of everything before it. In our test, with a film that takes 45 seconds to read, the first subtitle came after 3 seconds instead of 47.
- **Also when you skip far ahead or turn subtitles on in the middle,** on those TVs and in a browser. In the phone app, and on Android TV, Fire TV and Apple TV, that can still take a while.
- **What stays as it was.** Chromecast, Roku, DLNA, Jellyfin apps and Vibe's own player on Android load a subtitle in one piece, so there it still shows only once the film has been read. Films from an IPTV provider are read from the start only.
- **What we couldn't try.** We tested in Chrome, set up like a Samsung TV, and not on a TV itself.

**Films that get over a dropped connection · 1.0.64**

- **A film goes on when a worker drops out.** When the connection to another computer that converts for Vibe breaks, that computer keeps converting for up to two minutes, and the film plays from what is ready. If it stays away, the next machine in your list takes over. This needs the new version on both sides: update the server first, then the workers.
- **Some films stop once for a moment.** Not every film can change computers in the middle, for example many with surround sound or in HEVC. Such a film starts again by itself at the same place, with the same sound and subtitles. On an iPhone, iPad or Apple TV that can take up to 30 seconds. Vibe's own player on Android shows its error screen instead: choose *Play with the standard player* to go on. In a Jellyfin app the film may end with an error.
- **A graphics card that fails no longer spoils the next films.** Vibe sets it aside, goes on with your other cards or the processor, and tests it again by itself until it works. **Admin → Server settings → Transcoding** says which card it is and since when.
- **The right card on a PC with two.** On Windows, an NVIDIA card beside another graphics card is now recognised and can be used. If Vibe already converts with the other card, press **Use this** on the NVIDIA card in **Admin → Server settings → Transcoding**, under **Hardware detection**, then **Save changes**. Vibe notices new cards and new drivers by itself, when it starts and every six hours.
- **Up to 12 films at once on NVIDIA cards** instead of 8, counted for the whole PC.
- **A slow network is no longer taken for a slow computer.** When a film reaches a worker slowly, Vibe no longer switches to a faster setting for nothing.
- **Skipping over a slow connection.** In a browser, two quick skips could leave the picture standing. Now the film goes on after a few seconds.
- **Adding a worker** takes an administrator who is signed in. A script can no longer do it with an API key. Workers you have already added carry on.
- **Setup on Windows.** When Vibe isn't installed under Program Files, only administrators can change its folder now, with the tray app too. On a drive without permissions, such as exFAT, that isn't possible: there the tray app no longer updates by itself, and **Update now** asks for permission at the PC. To change that, uninstall Vibe (keep your data) and install it again under Program Files. And when your data folder is a whole drive or somebody's whole user folder, such as `C:\Users\Anna`, uninstalling never deletes it.
- **What we couldn't try.** We tested this with films made for testing, in Chrome, and on Linux and Windows computers without a graphics card. So nothing about graphics cards was tried on a real one. iPhones, TVs, Rokus and Jellyfin apps weren't tried either.
- **Phone app 1.0.53** shows on its transcoding page which graphics card is set aside.

**Subtitles and sound that match the file · 1.0.63**

- **A film or episode you have changed plays with the tracks it has now.** When a tool took subtitles out of a file, or you replaced the file, Vibe went on offering the old subtitles until the next scan, and those didn't load. Now Vibe notices the change when you press **Play** and reads the file again first. The sound or subtitle you picked is found again. If it is gone, your language settings choose.
- **A film that was still being copied when Vibe scanned it** plays as soon as the copy is complete, without another scan.
- **Some things still wait for the next scan:** DLNA and Play To, and songs and music videos you have changed. To do it now, press **Scan** next to the library in **Admin → Libraries**.
- **Resuming a download or a direct stream works for every file.** With about 1 file in 2,000 it started again from the beginning.

**Deleted films and series leave your library right away · 1.0.62**

- **Deleting in Radarr or Sonarr shows in Vibe right away.** When you deleted a film in Radarr or a series in Sonarr, Vibe could fail on the message about it, and the title stayed until the next full scan. Now Vibe checks that title's folder at once and removes the title when its files are gone. If you kept the files, the title stays.
- **Deleted titles that still show** go with the next full scan, which runs every 6 hours unless you changed that. To do it now, press **Scan** next to the library in **Admin → Libraries**.

**Security fixes · 1.0.61**

- **Fixes from a full check of Vibe's code.** We recommend that you update. The points below are what you may notice.
- **Subtitles, lyrics and book descriptions beside your files.** Vibe reads them only from the folders it serves. A file that is really a link to Vibe's own data or to system files is ignored.
- **Signing in.** Sign-in requests have a size limit. In Subsonic apps, wrong passwords from one address no longer lock you out everywhere. A Quick Connect approval that hasn't been used yet ends when you change your password.
- **Live TV.** A direct stream follows the viewing schedule and the stream limit, and ends when the schedule does. The guide address inside a playlist must be a web address, and playlists over 256 MB or guides over 2 GB are refused.
- **Discover** shows a title as available only when you can open it. Kids profiles that aren't allowed to request anything no longer have Discover.
- **Playing on your devices.** Only the person watching and administrators see what a TV or speaker is playing. Everyone else sees that it is in use.
- **Phone app 1.0.52.** A link can no longer change the address of a server saved in the app. If your server has moved, add its new address yourself.

**Auto that stops less on a slow server · 1.0.60**

- **Auto knows when it is the server that is slow.** When the server converts a film a little more slowly than it plays, Auto used to blame your connection, throw away what was loaded and change size again and again. Now it waits for a moment when a faster setting is on its way. If nothing makes the server faster, it goes down one size and keeps what is loaded. In our test the picture stood still for 1.3 seconds in the first four minutes, instead of 11 to 25. This works in a browser and in the TV apps for Samsung, LG and Hisense.
- **The message says why.** For example *"Lowered quality to 720p because the server converts too slowly"*. Before, it always said that it was the connection.
- **The next film starts right more often.** When Auto leaves a size because the server was too slow, Vibe remembers that, and the next films like it start with what the server can manage, in the phone and TV apps too. A slow connection doesn't count.
- **Going back up takes longer.** After such a step Auto waits until the server has had plenty to spare for five minutes of film. On a server that is only half as fast as the film, the first film still stands still for long; in the next one the pauses are much shorter.

**API keys that stay where they belong · 1.0.59**

- **A redirect no longer takes your key along.** When the address of a service in your settings redirects to another server, that server no longer gets the service's API key. This covers Radarr, Sonarr, Lidarr, Readarr, Bazarr, Gotify, Anthropic, Gemini, ElevenLabs, OpenSubtitles, Subs.ro, Schedules Direct and IntroDB. An address that only goes from http to https of the same name works as before.
- **The error says where the address leads.** It names the server it redirects to, so you can enter the address the service itself answers on. If you see this error after updating, that server may have received the key before: make a new one in the service.
- **Example plugin for Jellyfin, Emby and Plex.** The same fix is in version 1.0.1 of Other media servers. It is not part of this update: if you installed that plugin, install the new version from Vibe's source code.

**Films that keep playing on a busy server · 1.0.58**

- **Films make room for each other.** When a film starts, skips or is about to stop, other conversions that are well ahead of their viewers rest for a moment. The film that needs the server gets more of it, and the others play on from what is ready.
- **A faster setting for films that are converted too slowly.** When the processor can't convert a film as fast as it plays, Vibe goes on with a faster setting, or starts the next film like it that way. The picture stays almost the same, and there is nothing to switch on.
- **Then a smaller picture.** If that isn't enough, the picture gets smaller, never below 360p. In Chrome, Edge and similar browsers this can happen during the film, with Original or a quality you picked; everywhere else the next film like it starts smaller. With Auto the player still picks the size, often before the server steps in, and Vibe can need a few minutes of a film to learn from it.
- **Vibe remembers what your server can do.** The next films like it start with what worked, and Why in Stats for nerds says so when that means a smaller picture. When the server has plenty to spare, they start larger again. A restart or changed transcoding settings clear it.
- **Admin → Overview says what is slow.** It names a film that got a faster setting or a smaller picture, a disk or network share that is too slow, and 4K HDR that is too much for the processor.
- **Detecting hardware no longer holds up the server.** Films keep playing while Vibe looks for graphics cards, even when one of the tools it asks doesn't answer.
- **Phone app 1.0.51.** Admin → Overview shows these notes in your language.

**Smoother films, and a radio that keeps moving · 1.0.57**

- **Another copy plays instead of a conversion.** When a film has more than one file and your device can't play the best one as it is, Vibe now plays an equal copy that it can: the same cut, with your language and subtitles, and sound with as many channels. It starts faster and costs the server next to nothing. On a 4K screen a 1080p copy counts as enough; pick 4K · 40 Mbps in the quality menu to have the 4K file converted all the same.
- **Skipping no longer starts a conversion over.** Vibe keeps the parts of a film it has already converted while you watch. Skip back to one of them and it plays right away, and the conversion carries on with the first part that is missing.
- **Conversions get over trouble by themselves.** When another computer that converts for Vibe drops out, a network share goes away for a minute or two, or the disk for converted video is full, the film carries on as soon as it can. Admin → Overview says when that disk is full.
- **Conversions take a break on Windows too.** Once about 3 minutes are ready ahead of you, the conversion pauses, as it already did on other systems, so your PC gets to rest. In return, a skip of more than about 3 minutes takes about 2 seconds or more, and the graphics card and the film's file stay in use for as long as you watch.
- **Radio and Endless no longer go round the same few songs.** Artists now take turns, so you hear many more of them. When everything that fits has been played, the music goes on with what you heard longest ago. And after you open the player again, a radio carries on once you press Play.
- **Every copy gets its own subtitle.** When a title has more than one file, Download missing subtitles now finds the subtitle that matches each of them, and no longer downloads the same one again.
- **Phone app 1.0.50** plays another copy in the same way, on phones and on Android TV and Fire TV. A skip also leaves a paused Chromecast paused.
- **No new Mac downloads for now.** From this version on the server comes for Windows, Linux and Docker; 1.0.56 stays the last one for Mac.

**TV menus you can read · 1.0.56**

- **Full-size lists on the TV.** On Samsung, LG and Hisense TVs, Genre, Year, Sort and every other dropdown now open a large list in the middle of the screen, starting on your current choice. The TV used to draw them as a thin strip in a corner, with the choices cut off. OK picks and Back closes; LG's pointer remote and your phone as the remote work too.
- **Quick presses land where they should.** Dialogs on the TV now appear at once. A press right after one opened could move around the page behind it.

**Phone and TV app fixes · 1.0.55**

- **Phone app 1.0.49: fewer crashes and freezes.** The phone and TV apps move to React Native 0.88.2, which fixes several rare crashes and freezes on iPhone and Android, and the last line of a text going missing on Android 15 and later.
- **Newer Docker base.** The Docker image is built on the latest update of its Node.js base image.

**Phone app update · 1.0.54**

- **Phone app 1.0.48: updated components.** The app's navigation, notifications, secure storage and keyboard handling move to their latest versions. Nothing changes in how you use the app, and the server works as before.

**Faster TV guide imports · 1.0.53**

- **TV guide files load faster.** Vibe reads large XMLTV guides several times faster than before.
- **Correct accents in more guides.** Vibe now follows the text encoding a guide file names, so guides in older encodings such as ISO-8859-1 show their accents properly. If a guide's accents look wrong after this update, the file names the wrong encoding: ask its provider to correct it.

**Updated components · 1.0.52**

- **Newer building blocks.** The web server (Fastify), its file upload handling and the website's page navigation (React Router) get their latest fixes. Nothing changes in how you use Vibe; the phone and TV apps stay as they are.

**More of the Jellyfin apps: phone apps, music and live TV · 1.0.51**

- **The official Jellyfin phone apps and Jellyfin's website.** With Admin → Jellyfin apps on, Jellyfin for Android, Jellyfin Mobile for iOS and Jellyfin's own website at /jellyfin/web now work with Vibe, alongside Android TV and Swiftfin. Vibe downloads the website the first time you turn the feature on; Admin → Jellyfin apps shows its progress, and there is a way to install it from a file when the server can't reach the internet. Findroid, Streamyfin and Infuse should work too.
- **Music in the Jellyfin apps.** Albums, artists, songs, genres and playlists, with lyrics, instant mixes from Vibe's radio, and playlists you can make and edit. Plays count once and reach your history and Last.fm or ListenBrainz just as in Vibe. Android Auto works through Jellyfin for Android.
- **Live TV in the Jellyfin apps.** Channels in your own order with favourites, the guide, and channels that play through Vibe's tuner sharing. Record a programme or a whole series (it becomes a Vibe recording rule) and watch your recordings, grouped by series.
- **Skip intro, scrub previews, search and surround sound.** The Jellyfin apps get Vibe's skip intro and credits buttons, thumbnails while seeking, search for people and live TV, filters for each library, and surround sound passthrough when a film has to be converted.
- **Vibe's rules still apply everywhere.** Library access, parental limits and tags, viewing schedules, live TV and recording permissions, and stream limits work the same in the Jellyfin apps. The new Help Centre article "Use Jellyfin apps with Vibe" explains how to set it up.

**Jellyfin apps, parental tags and schedules · 1.0.50**

- **Use the Jellyfin apps with Vibe.** Turn on Admin → Jellyfin apps (it's off by default) and Jellyfin for Android TV and Swiftfin can sign in, browse and play your films and series. Accounts sign in with their password. Profiles, and accounts with two-step sign-in or single sign-on, use Quick Connect: approve the code on the /link page of the Vibe web app. Parental limits apply just as in Vibe. It's a stopgap so you can use the Jellyfin apps alongside the Vibe apps; the official Jellyfin phone apps, and music and live TV in the Jellyfin apps, come in later updates.
- **Parental controls by tag and time.** In Admin → Users, each user and profile can have Blocked tags and Allowed tags, matched against genres: blocked titles are hidden and never play. A Viewing schedule sets the days and times playback may start. Outside them people can still browse, but nothing plays.
- **Music video libraries.** A new library type, Music videos, groups videos by artist. Artist pages get a Music videos row, a song can open its video with Watch the music video, and Home has Recently added music videos.
- **Vibe server for Mac.** A macOS download now runs the server on Apple Silicon and Intel Macs, alongside Windows and Linux. It uses FFmpeg from Homebrew.
- **Phone app 1.0.47** shows music video libraries, an artist's music videos and the video for a song. Its admin screens can set blocked and allowed tags and viewing schedules for users and profiles.

**Statistics and who played what · 1.0.49**

- **See each other's Liked Songs.** Everyone keeps their own Liked Songs, and can now open other people's under Playlists → Shared, named like Ana's Liked Songs. Only the owner's likes change it.
- **Who played what in Recent activity.** Admins see who started watching or listening to what, and on which device, for example Ana started watching The Bear · S1E1 on iPad. Music shows once per person per half hour so it doesn't bury everything else.
- **This week.** Admin → Overview and Activity have a This week summary per person: time watched and listened, plays and what they played most. Once a week the summary is also added to Recent activity.
- **Statistics like Plex.** Admin → Statistics shows plays per day split into music, films, TV and live TV, each person's top titles, and the most played films, shows and artists.
- **Radarr and Sonarr set up in one click.** Admin → Radarr / Sonarr has Set up webhook. New downloads then rescan just that title's folder, so they show up in seconds.
- **Log size limits.** vibe.log rotates at 10 MB, keeping 3 old copies. Old crash reports are cleared by the cleanup task, and Docker logs are capped too.
- **Phone app 1.0.46** has a Music tab in the bottom bar in place of My List, which moves to More. It also shows other people's Liked Songs read-only, opens a film, show or episode when you tap its picture in the Home carousel, and fixes the bottom bar disappearing after a film, show or live TV ended.

**Music that picks up where you left off · 1.0.48**

- **Phone app 1.0.45: Now Playing opens full screen.** Start a song, album, playlist or radio and Now Playing comes up at full size, on the website too. Music started from the car or a remote control still plays without opening it.
- **Pick up where you left off.** The music player remembers your queue, the song and where you were in it on each device, for 30 days. Open the app again and press Play to carry on.
- **Import playlists on your phone.** More → Import playlists brings in playlists from YouTube, Plex, a Deezer or YouTube link or an export file, right on the phone. Spotify and Tidal open the website's import page.

**Music Home and new Made for you lists · 1.0.47**

- **Phone app 1.0.44: the music library opens on Home.** Your playlists come first, then Radio: tap Party, Workout, Chill or another mood and it plays straight away, or open Mix it for beat and decade. A few big genres sit below, with More genres and Find a genre for anything more specific. The separate Radio page is gone; the Radio button in Now Playing opens Mix it, and the car has a Mood & genre radio folder.
- **Downloads sorted by library.** Downloads has a chip for each library (Music, Movies, Series …), series are grouped by show, and playlists and albums you downloaded earlier show as whole lists again instead of loose songs.
- **New releases is new music again.** It now holds only songs released in the last 90 days, and Newly added is its own playlist of music added to the server this week. The albums card is now New releases to request.
- **Genre mixes and charts in Made for you.** Every Monday: Latino, Hip Hop & Rap, Manele and Romanian mixes, plus one for each big genre you have plenty of. Every Friday: Top 100 USA, UK and Romania and Top Worldwide, made from the songs on your server, with a Missing from this chart list to request the rest. Admins choose the chart countries in the music settings.

**Radio that stays fresh · 1.0.46**

- **Radio no longer plays the same songs in the same order.** Songs you played in the last week stay out of Radio while there is enough else to play, and Radio picks among the best-fitting songs instead of always the same one. Every radio, genre radios included, keeps the style and energy it started with.
- **Phone app 1.0.43: a simpler music player.** The DJ, Your DJ and Automix are now on the web only. On the phone, songs fade into each other over 5 seconds by default (Off or 1–12 seconds under Crossfade), albums played in order run on without a gap, and skipping a song early counts against it in Radio.
- **New music is analysed after a scan.** Music added by any library scan is analysed for Radio and the DJ about a minute later, and the admin music settings show how much of the library is analysed.

**Offline downloads and DJ upgrades · 1.0.45**

- **Downloads play in airplane mode (phone app 1.0.42).** Downloaded movies, episodes and music no longer stall on cinema intros, expired iOS container paths or background network calls when offline. Converted audio downloads now use standard fast-start M4A files for reliable local playback, and switching to airplane mode switches straight to offline mode.
- **Smarter DJ transitions.** The web DJ now supports subtle ±1–2 semitone harmonic key shifting and 3-band EQ mid carving across bass swaps, re-checks manual cue overlaps, and aligns the mobile DJ stretch limit to 6%. Analysis v6 adds loudness-weighted band densities, per-window RMS, 16th-note swing detection and recurrence-checked section labels.

**DJ transitions · 1.0.44**

- The DJ now checks the actual overlap for competing vocals, bass and conflicting rhythms. It can move the mix point or make a quick cut. The default tempo limit is 6%, including half-time and double-time matches.
- Existing tracks gain the new analysis in batches. Update the phone or TV app to 1.0.41 for the same checks after a cue moves.

**Movie playback and CarPlay · 1.0.43**

- New movies on Samsung TV and phones start at the beginning even when several minutes have already buffered. Resume keeps your saved position. If a previous jump was saved, use Start Over once.
- **iOS / Android 1.0.40.** On CarPlay, use Shuffle and Repeat on the Now Playing screen. Repeat cycles through All, One and Off. Tap More for Mix it up and Start radio.

**DJ sets and transitions · 1.0.42**

- **iOS / Android 1.0.39.** Open Library → Your DJ to play a prebuilt set, including Open format and Party rush. Tap a card to change its transition style or press Play for the suggested mix.
- Auto varies fades and swaps even with incomplete beat data. Energetic uses a short swap when a timed cut would be unreliable. The booth keeps quick cuts on their planned bar.

**Music downloads and CarPlay in 1.0.41**

- **Phone and TV app 1.0.38.** Find your music playlists and those shared with you under Music → Playlists. On your phone, open a downloaded playlist to play, shuffle or remove it in one go. Songs used by another downloaded playlist or album stay on your device.
- **Offline covers.** The app restores artwork paths after an update and checks for missing covers when downloads are allowed. If an older playlist appears as individual songs, tap Download all on the original playlist to regroup them. Completed downloads are reused.
- **CarPlay.** Home now shows playlists, song suggestions and downloads. During a DJ mix, Like and Report damaged follow the song you hear as the decks change over.

**Music and DJ playback in 1.0.40**

- **More variety in DJ mixes.** Choose Anything on your phone to draw from across your eligible music library. The DJ still considers tempo and key. You can still start with a favourite or a specific song.
- **Phone and TV app 1.0.37.** The player looks for downloads again after an app update and can stream a song if the local copy fails and you are online. Mix Now keeps the planned transition, including quick cuts and swaps. Background playback uses audio updates to keep the mix moving while the screen is locked.

**AI downloads that finish on Windows in 1.0.39**

- **Beat This! and auto-subtitles download again.** On Windows PCs with Bitdefender or Microsoft Defender, downloading the Beat This! beat model's AI runtime (and the whisper program for automatic subtitles) could fail with "EPERM: operation not permitted". The antivirus checks the new files for a moment right after they arrive, and Vibe gave up instead of waiting. Now it waits a few seconds and finishes the download. If you saw the error, click Download now again.

**Updated components in 1.0.38**

- **Newer building blocks.** The web player's streaming library (hls.js) moves from 1.5 to 1.7, and the web server (Fastify) gets its latest fixes. Nothing changes in how you use Vibe; the phone and TV apps stay as they are.

**Downloaded music that plays, and clearer logs in 1.0.37**

- **Downloaded songs play.** A song with its cover art built in failed whenever the server converted it for a download, so downloaded music stayed in error and did not play. iPhone and iPad also converted lossless songs (FLAC, WAV, AIFF) that they play as they are. Now a converted song keeps only its sound, and with the phone app 1.0.36 lossless songs download as they are.
- **Downloads keep music apart from films (phone app 1.0.36).** The Downloads screen has a **Music** section and a **Movies and TV** section. An album or playlist saved with **Download all** is one row, with how many of its songs are downloaded, and removing it removes its songs, except those another saved album or playlist still has. Songs no longer show a film icon or a video quality.
- **Logs that show both sides of a problem.** Server log lines about playback name the device with its app and version, for example *Living room TV (androidtv 1.0.35)*. **Devices** (Admin) now shows the version an app runs now, not the one it signed in with. The phone and TV app 1.0.36 sends its playback and download failures to the server log, with the account, the device and the app version.

**Live TV that finds your other tuner in 1.0.36**

- **A channel plays from your other HDHomeRun when the first one is full.** Two HDHomeRuns can give the same channel different numbers, for example one on an aerial and one on cable. Vibe only treated channels with the same name and number as copies, so when every tuner on one device was in use, you were told so, even while the other device had tuners free. Now a channel with the same name on the other device is used too. When that device has two channels of that name and neither has the same number, Vibe does not guess. This applies when **Live TV sources with the same channels** (Server settings) is set to **Fallback**, the default. Recordings use the same rule.
- **The server log says why no other tuner was tried.** When every tuner is in use and no other source has the channel, the log names the reason: no channel of that name, two of them, hidden, a source turned off, or **Separate**.
- **Stopping Vibe ends the channels it keeps tuned.** A channel stays tuned for a few seconds after you stop watching it, so switching back is instant. When Vibe was stopped during those seconds, it left that channel to the operating system to end. Now Vibe ends those channels itself before it stops.

**Smoother playback in 1.0.35**

- **Live TV, films and episodes.** When the player refreshes a playlist, the server keeps the same address for each video segment already listed. This helps prevent repeats and interruptions on players that check those addresses.
- **iPhone and iPad.** If a streamed film or episode stops moving for 30 seconds without an error, the app tries to reconnect at your last position. A normal pause stays paused.
- **Fire TV and Android TV.** The app checks playback more often so that a rolling live TV playlist is less likely to trigger an unnecessary channel reload.

**Security checks in 1.0.34**

- **Clearer safety checks for backups and video playlists.** GitHub's automatic security scan flagged three places in the server. None of them could be misused. Restoring, downloading or deleting a backup only ever uses a file from the backups folder, and a video's playlist is always sent as a playlist, never as a web page. Both now make that check in a form the scanner recognises. Nothing changes in how they work.
- **The folder browser gives a clear error for an odd request.** The third place is the folder browser for choosing library folders. Only administrators can open it, and it shows folder names, never files or what is in them. It has to reach every folder on the server, so it stays as it is. A request for two folders at once got a server error; now it gets a clear message.

**Live TV that shares a busy tuner in 1.0.33**

- **A channel someone is already watching plays instead of an error.** Since 1.0.32, each quality of a channel uses a tuner (or a provider connection) of its own. When none was free, a TV at home could say all the tuners were in use, for a channel that a phone away was already watching at a lower quality. An iPhone away could say the server was busy, while that channel was already being converted for someone else. Now Vibe first tries every source that carries the channel. When none has a tuner, connection or converter left, it joins the stream of the channel already running at the nearest quality, which can be lower or higher. When only the converters are full and nothing is running to join, a player that can play the channel as broadcast gets it at full quality. When the server is that busy, this can go above the **Remote bitrate limit** or a person's maximum bitrate, so that the channel plays.
- **Lowering the quality no longer ends in an error.** When the app lowered a channel's quality after stalls and no tuner was free, the picture turned into an error. Now the channel keeps playing.
- **Catch-up keeps your place.** Lowering the quality of a catch-up programme started it again from the beginning. Catch-up now keeps the quality it started at.
- **More internet TV fits your connection.** A provider's channel that Vibe repackages for the phone or TV app is now also sent at a quality that fits your connection.
- **A converted channel reconnects after a dropout.** When the app asks the server to convert a channel it can't play as broadcast, a dropout could end in an error. Now it reconnects, as it does for other channels.
- Reconnecting a converted channel needs the new phone and TV app. The other fixes need only the new server.

**Live TV that keeps playing on mobile data in 1.0.32**

- **Live TV fits your connection.** Away from home, live TV was always sent in full HD (8 Mbps), whatever the connection, so on mobile data it froze after about a minute. The phone and TV apps now measure the connection when a channel starts, and Vibe sends it in 1080p, 720p, 480p or 360p to fit, as it does for films. At home on fast Wi-Fi nothing changes. If the channel still stalls a couple of times, the app restarts it at a lower quality. The **Remote bitrate limit** (Server settings) and each person's maximum bitrate now apply to live TV too.
- Measuring the connection needs the new phone and TV app. The limits apply with the new server alone.

**Recordings that use your second tuner in 1.0.31**

- **Recordings use every source that carries the channel.** When two HDHomeRuns carry the same channel, or an HDHomeRun and an internet TV provider do, a recording is marked as a conflict only when all of them are busy. It records from whichever has a tuner free. Before, with two HDHomeRuns of 2 tuners each, a third recording at the same time was not recorded, even though the second device was idle. A recording waiting to resume keeps its tuner. A lower-priority recording never takes the tuner a higher-priority one needs. This applies when **Live TV sources with the same channels** (Server settings) is set to **Fallback**, the default. With **Separate**, each recording uses its own source, as before.
- **Big channel lists are faster.** With two sources of tens of thousands of channels, the channel list and the switch to a backup tuner are much faster.
- **Your DJ no longer adds to the server's memory.** Each top-up of a set used to leave a new database query in memory for as long as the server ran. Now one query is reused.
- **Music information services know who is asking.** Vibe now gives its project page when it asks MusicBrainz, TheAudioDB, the weather service and Schedules Direct for information, as MusicBrainz asks every app to. It never names your server or you.

**Safer server links, DJ sets that keep going and the Galaxy Fold in 1.0.30**

- **A link can no longer send your sign-in to another server.** The app now reads a server address the same way the phone's network code does. An address with a backslash, a user name or spaces is refused, so a crafted invite link can't keep your saved sign-in while the app talks to a look-alike server, or reach an internet address over plain http as if it were on your home network.
- **TV link codes can't be guessed.** After 10 wrong link codes from one account in 10 minutes, or 30 from one address, Vibe stops accepting link codes from it until the 10 minutes are up. Nobody can sign a waiting TV into their own account by trying codes.
- **Recent searches are kept per person.** Each server, account and profile on the phone or TV has its own list, so a kids profile no longer sees a parent's searches. Signing out of a server clears its lists.
- **DJ sets keep going.** A continuous set no longer stops after six songs when the DJ had to widen its mood, and a song is no longer queued twice at the start. The booth now says when the DJ widened the mood or tempo. A start that fails keeps the set and filters you chose and shows why at the top. The Any chips for era and mood read properly, a set starts the same from its card and its play button, and the set cards fit on Apple TV and Android TV. Starting a film or a stream now pauses a DJ mix, not only the music player.
- **Radio says there isn't enough music in your language again** when nothing in your library fits, instead of the server's English message.
- **Admin settings in the app ask before throwing away changes.** Leaving a settings page, a user, a profile or a bulk edit with unsaved changes, by a tab, Back or a swipe, asks first.
- **Notices on iPhone** appear above the keyboard and above Save buttons, and VoiceOver reads them once without losing your place.
- **Galaxy Z Fold 3, 4 and 5:** the player and sheets now know which way the fold runs, so Flex Mode puts the picture above the fold and book pose keeps menus on one side. Option menus (audio, subtitles, quality, sort) keep clear of the crease too. Galaxy Z Flip and Razr screens get films converted for their own screen again, not in 4K.
- **Smoother screens.** The tab bar's room stays put when a player closes over a show, so the last episode isn't hidden. The side rail stays while you type on an iPad. Back from Settings goes to where you opened it. The A–Z rail in a library no longer comes and goes with the mini player, and library tiles in a row line up. Movie Match finishes a deck whose film was deleted instead of loading for ever. Admin activity no longer shows a row twice, and saving a user someone else deleted no longer creates them again. On a TV, a theme song or the ambient screen no longer starts over a DJ mix.
- The changes need the new phone and TV app (the Galaxy Fold change needs the new Android app). The server gets the link-code limit and the Movie Match fix.

**Live TV that says why, phones that decode it themselves, and errors you can always close in 1.0.29**

- **Live TV says why a channel won't start.** When an HDHomeRun has every tuner in use, or a channel has no signal, the player now says so. Vibe no longer mistakes the tuner's refusal for a graphics card problem: it used to try the graphics card, then the processor, then software, over and over. When every tuner is busy, Vibe frees the ones it was keeping ready for nobody and tries once more. A channel with no signal on one HDHomeRun is tried on the next. Vibe now reads how many tuners an HDHomeRun has.
- **Phones and Fire TV play live TV themselves.** The apps tell the server which video they can decode, so the server sends the tuner's picture as it is and converts only what the device can't play. **Decode live TV on this device** (Settings → Playback → This device) is on for Android phones and Fire TV, and off for iPhone, iPad and Apple TV. Turn it off if channels don't start, stutter or look jagged. In a TV's browser the same switch is there in TV mode. It starts off on Samsung, LG and Hisense TVs, whose browsers often can't show a tuner's picture as it is sent, and on in Fire TV and Android TV browsers. Multiview tiles are converted only when the browser can't play their video. Desktop browsers now get an HDHomeRun's MPEG-2 channels converted at once, instead of sound with a black picture.
- **An error in the app can always be closed.** The error screen has Close and a back arrow, readable in light themes too, and Android Back closes it. Retry starts afresh. The player, live TV, multiview, photos and Wrapped have their own crash screen with a way back, so you no longer have to close the app.
- **The DJ on phones and TV sticks sounds like the style you chose.** Smooth keeps long, gentle blends. Automatic blends over about 8 bars with quick swaps. Energetic uses short blends, and a quick cut on the beat when two songs can't be beat-matched. Minimal uses short, plain crossfades. Swaps hand over within a beat, or over a bar in Smooth. The DJ screen starts with your Transition style (a set picks its own), and Settings → Playback shows it even with Automix off. Blend lengths follow the style on the web too.
- **Your DJ no longer freezes the server.** On big music libraries, starting or topping up a set could hold the whole server for 3 to 6 seconds while it rebuilt its music index. The index is now rebuilt in the background, small sets are searched directly, and an album or artist edit refreshes only its own songs.
- **Fewer warnings from music services.** When MusicBrainz or TheAudioDB say they're busy, Vibe stops asking them for a while and logs it once, not once per artist. Those titles are asked again on the next run instead of counting as failed. The Recognise music summary says whether identification is on and which services didn't answer. Server log lines are coloured by their level, so an information line that mentions errors is no longer red.
- **Fewer conversions for films on TVs.** A TV browser's 1280 × 720 screen no longer stops it from playing 1080p films, so Vibe repackages them instead of converting them. The film start line in the log names the device.
- Live TV decoding, the error screens and the DJ styles need the new phone and TV apps. The rest is in the server and the web app.

**A tab bar on every screen, DJ sets and the iPhone Duo in 1.0.28**

- **The tab bar stays on every screen of the phone app.** It used to disappear on pages opened from a tab, such as DJ mode, Radio, Requests or an album, and the now-playing bar was left floating above the gap the tab bar left. Now the bar stays, the now-playing bar sits just above it, and tapping a tab takes you back to that tab instead of opening a second copy of it. On tablets the side rail stays the same way.
- **DJ mode has ready-made sets:** Warm-up, Peak time, House party, Throwback party, Workout, Road trip, Sunday morning, Dinner party, Deep focus, Golden hour, After hours and Your favourites, plus a Christmas party from 1 December to 6 January and New Year’s Eve. A set fills in the setup, and you can change anything before you start. Sets built on one kind of music show only when your library has it.
- **Pick the music by type, era and mood.** Music types such as Electronic, Hip-hop & R&B or Soul, funk & disco gather your library’s own genres, so one tap chooses Deep House, Techno and Drum & Bass together. Eras run from the ’60s to the last three years, plus ’80s–2000s and Classics (before 1980). The tempo chips now really narrow the music, and slow and fast also ask for calm or lively songs. When nothing in your library fits a mood or tempo, the DJ widens it and says so instead of stopping with an error.
- **The DJ booth** shows its labels and numbers in your language, asks before Stop throws away a mix you haven’t saved (or saves it for you), and uses two columns on tablets.
- **Ready for the iPhone Duo and other foldables.** The app fills the inner display. The player splits around the fold when the phone is half open, sheets stay clear of the crease, and grids choose their columns from the width. Folding or unfolding keeps your place in grids, the home carousel, photos, the queue and lyrics. Album, playlist and podcast pages put the cover beside the title on short and wide screens. A film started folded is no longer held to the smaller screen’s quality once you unfold.
- **Now Playing** scrolls and plays lyrics more smoothly, the heart beside each Up Next song works with VoiceOver and TalkBack, Stop asks before clearing a long queue, and dragging the seek bar no longer fights the page scroll. Radio says why it couldn’t start instead of always blaming your library.
- **Easier to use everywhere.** A full review of the app fixed about a hundred problems. Library tiles are readable in light themes. Screen readers hear progress and watched state on posters, what’s on each channel, and each PIN digit. Cancelling a half-finished download, unpairing a TV, deleting a bookmark and resetting the channel order ask first. Times follow your 12- or 24-hour setting and ratings your language. The keyboard no longer covers comment, reply and settings fields. Android’s Back button works in Settings and Discover. Movie Match keeps its buttons on screen, and a vote that fails no longer loses the card. On iPhone, notices such as “Added to queue” appear briefly above the tab bar instead of as an alert you have to dismiss.
- **Android:** videos pause when headphones are unplugged and make way for calls and other apps’ sound.
- The changes need the new phone and TV app; the server stays the same apart from translations.

**Safer first-time setup and saved passwords in 1.0.27**

- **Setting up a new server needs a setup code unless you open it from your home network.** Opened by the server's address on your home network, setup works as before. Opened any other way (your domain, or from the internet), the admin account step asks for a one-time setup code. The installer shows it when it finishes, and Vibe writes it in its log and in `setup-code.txt` in its data folder. Five wrong codes block that address for 15 minutes. Nobody who reaches a new server first can claim it, not even through a web page that points its own name at your server.
- **A stolen session can no longer add a password, PIN or two-step sign-in to an account that has none.** Accounts that use single sign-on, and home profiles without a password, must have signed in on that device in the last 10 minutes to add one (with single sign-on, for a single sign-on account). Otherwise Vibe asks you to sign out and sign in again.
- **Saved keys and passwords stay with the address they were saved for.** When you change the address of Radarr, Sonarr, Bazarr, an AI service, a notification service, Home Assistant, single sign-on, a Live TV source, the Security dashboard or an Emby, Jellyfin or Plex import, Vibe asks for the key or password again instead of sending the saved one to the new address. A new path on the same server keeps it.
- **Installer: visitors over IPv6 can be banned.** With Caddy, Nginx or no proxy, the installer gives Vibe's network IPv6 when the server has it and Docker is 27 or later. Vibe then sees each visitor's own IPv6 address, so fail2ban and CrowdSec can ban one; before, they all arrived from the same Docker address and couldn't be. Turning it on restarts the containers once. `--no-ipv6` keeps IPv4 only, and the installer falls back to IPv4 by itself if Docker can't create the network.
- The changes are in the server and the installer; the phone and TV apps stay the same. On a server already installed, the first `install.sh --upgrade` (or weekly automatic upgrade) updates the installer and the next one turns on IPv6.

**Safer sign-ins, a library that keeps its history and complete Subsonic lists in 1.0.26**

- **Your history stays when files move.** Moving or renaming music (with Picard, beets or by hand), audiobooks or episodes keeps plays, likes, playlists and lyrics edits. A linked folder whose share answers with an error, or a scan of only some folders, no longer removes titles or splits a show in two.
- **Better file names:** anime episodes named "Show - 01" get their episode number, and a name like "Blade.Runner.2049.2017" finds the 2017 film. Two libraries can no longer be given overlapping folders, which made scans move files between them.
- **Safer sign-ins.** Turning on two-step sign-in asks for your current password, so someone with a stolen session can't lock you out. Changing **Admin → Network** needs an administrator signed in on a device, not an API key. A profile loses the request permissions its owner lost. Single sign-on logins that are waiting can no longer fill the server's memory.
- **"Max concurrent transcodes" counts everything:** films, converted downloads, DLNA and Play To, and live TV conversions. Before, the server could run several times more conversions than the setting allowed.
- **Recordings:** recording a programme again after cancelling it no longer overwrites the recording you kept, and one recording that fails to start no longer stops the others due at the same time.
- **Subsonic apps see your whole library:** artist, folder, starred and playlist lists no longer stop at 500. Browsing by year, Recently played, Most played and search now work. Plays from Subsonic apps count in Stats, Made for you and Your DJ, and their conversions are limited so one app can't keep the server busy.
- **Last.fm scrobbles are no longer lost** when Last.fm is down: they are kept and sent later. Time spent paused no longer counts as listening, and play counts go above 1.
- **Backups no longer freeze the server** while they are made, and a backup that fails part-way no longer holds up the next ones.
- **Phone app:** locking an iPhone while casting no longer pulls playback back to the phone. **Link a TV** shows the device and where it is before you approve. Removing a saved server asks first, says what it deletes and signs the phone out of it. A converted download that fails part-way is no longer saved as a whole film.
- **Web:** **Admin → Network** no longer crashes when the public address has no https://, kids profiles made in **Admin → Users** use your kids defaults, and Auto quality no longer leaves the player showing paused after it changes quality.
- **Installer:** the weekly automatic upgrade (and `install.sh --upgrade`) works again; it stopped with an error on every run.
- The server update brings the library, sign-in, transcoding, recording and music fixes. The phone changes need the new phone app, and phone apps before 1.0.26 can't turn on two-step sign-in (the web can).

**Reliable library detection and smoother iPhone playback in 1.0.25**

- **Films no longer disappear when a network share is slow to wake.** A share that took a while to answer during a scan could have its films, shows and everyone's watch history removed; they came back later as new, with no history. Now nothing is removed under a folder that didn't answer, stopped answering or couldn't be read.
- **New files on network shares are no longer missed.** Automatic detection marked a folder as checked before the scan had read it, so a share that dropped or a restart part-way lost the change until the next full scan. A folder now stays due until a scan confirms it was read, and a file still being copied when it was found is read again once the copy finishes.
- **One slow share no longer holds up the others**, and waiting for a share that doesn't answer no longer keeps a processor core busy.
- **Scan all libraries tells you when a share was offline.** **Admin → Tasks** shows an error naming the library and folders it couldn't read, and tries again after 30 minutes (then 1, 2 and 4 hours) instead of the next day. A scan no longer hangs when a share stops answering part-way, and it no longer waits hours behind thumbnails or music analysis.
- **Disk-friendly mode:** a library spread over several disks is scanned one disk at a time, and a disk counts as done only once it was really read.
- **More is found automatically:** files in linked (symlinked) folders, a library folder that is a link to a network share, two libraries on the same folder, a disk mounted on a library folder after the server started (Linux), and shows holding a folder the server may not open. A folder written to non-stop, such as a recording or a download, no longer holds back other new files for more than 5 minutes, and disks mounted on demand can stay asleep when idle.
- **System, recycle-bin and snapshot folders are skipped:** lost+found, System Volume Information, NAS recycle bins (@Recycle, #recycle) and #snapshot. Files that had been added from them leave the library.
- **Live TV no longer freezes on iPhone, iPad and Apple TV** a few seconds after you tune in or after a channel reconnects. The server now keeps each channel's playlist steady itself, with pieces of one length, and a channel starts with two pieces ready. Standard-definition channels are no longer enlarged to 1080p on the processor, old pieces no longer pile up on disk after a reconnect, and a quality the player has left stops converting within seconds.
- **Auto quality in the phone app follows your connection.** It remembers your speed separately for Wi-Fi and mobile data, so a film started on 4G after you leave home no longer starts at Wi-Fi quality. If a film keeps stopping to load, the app measures again and switches to a lower quality where you were. Phones and tablets get conversions sized to their screen (1440p rather than 4K on an iPhone), which saves data and server work. A live channel that won't start is tried once more converted, as in the browser.
- **Loading is no longer reported as a pause**, so it no longer sets off pause webhooks, Home Assistant automations or Trakt. Admins see in a session's details when a viewer's player kept stopping to load ("Player stalled 3 times (20 s in all)"), and the server log notes it when the session ends.
- **Fixed:** turning subtitles off or switching streams no longer briefly freezes the iPhone app while a video loads.
- The server update brings the library, scan and live TV fixes. The Auto quality, loading and screen-size changes need the new phone app.

**Your DJ, a song menu and music without signal in 1.0.24**

- **Your DJ no longer freezes the server.** On a large music library, each time Your DJ fetched more songs the server stopped for 4–5 seconds, pausing everyone's films and music. It now takes well under half a second.
- **The TV app keeps you signed in.** On LG and Samsung TVs, switching profile or the server restarting after an update could send you back to the sign-in page. Now a server that is restarting shows **Retry** and you stay signed in. Filter buttons such as Genre and Year show one clear ring when selected instead of two, and the top bar stays solid as you scroll.
- **Live TV keeps playing through hiccups.** On TVs and in the browser, a channel could play a few seconds, stop to load, then play again. After a hiccup the player now waits until it has a few seconds in hand, so later ones pass unnoticed. The server log now shows each channel started, how it reaches the player, and a warning when a channel can't be converted as fast as it plays.
- **A menu on every song in the phone app:** Play next, Add to queue, Add to playlist, Start radio, Go to album or artist, Download and Report damaged.
- **Music keeps going through weak signal.** While you listen, the phone saves the next songs ahead of time (5 by default, 0 to 20 under **Settings → Songs kept ready**), on Wi-Fi or mobile data.
- **Downloaded albums and playlists play with no connection.** After **Download all** on an album or playlist, it shows under **Downloads → Albums and playlists** and plays whole offline.
- **Download over Wi-Fi only, or Wi-Fi and mobile data**: a clear choice in Settings. Wi-Fi only stays the default.
- **DJ mixes on phones stay on the beat.** Blends start exactly on the beat, and one that can't be kept in time becomes a short plain fade instead of two songs out of step.
- **More in CarPlay and Android Auto.** Now Playing gets **Mix it up**, **Start radio** and **Report damaged**. The Music tab adds Albums, Songs, Song radio and Downloads, which play with no connection.
- **Songs played from the phone count.** Downloaded songs and songs kept ready now add to your history, Stats ("From a file on the phone"), Last.fm, ListenBrainz and Your DJ.
- **Safer sign-ins.** The token in a media link now only plays media, however it is sent, so it can't read or change an account. Remote control and live updates accept only a one-time ticket (apps from 1.0.11 on already use one). The phone app asks you to sign in again when a saved server turns up at a new address; the Roku app no longer sends your sign-in to a server it is only checking; and the Samsung, LG and Hisense start page reaches a server on the internet over https:// only, unless you type http://.
- **Fixed:** in the browser, a video that failed to load once kept failing until the page was reloaded.
- The server update brings the Your DJ, TV app, live TV and server security fixes. The phone, Roku and Samsung/LG/Hisense start page changes need the new versions of those apps.

**Live TV on iPhone, iPad and Apple TV in 1.0.23**

- **TV channels from an HDHomeRun or another TV tuner play on iPhone, iPad and Apple TV.** They kept loading because Apple's player can't show the video format tuners send. The server now converts it for these apps, so no app update is needed. Each channel watched on an Apple device is converted once, however many people watch it. Radio and internet TV channels are unchanged.

**Security choices and a full check-up in 1.0.21**

- **Leaving a kids profile needs a grown-up.** A kids profile switching to a profile that has no PIN now asks for the account owner's password. If the owner signs in only with single sign-on, give that profile a PIN instead.
- **Recordings are for DVR users.** Only admins and people allowed to use the DVR see recorded TV. Kids profiles of those accounts see recordings within their rating.
- **Nobody else can lock you out.** Wrong passwords now lock an account only for the network they came from, so someone else can't keep you from signing in. Checks of your current password or two-step code now stop after 5 wrong tries.
- **Links only open media.** A sign-in token in a web address now only opens videos, music, pictures and downloads. Other websites can no longer use your account from the browser, except those an admin adds under **Admin → Network → Other websites**. Scripts that put a token in the address to call the API must send it in the Authorization header instead.
- **Fixed:** cancelling a recording between two parts deleted what was already recorded; Smart home settings lost your typing every few seconds; tapping a rating star on a phone opened a cast member; the folder browser's Go saved the library form behind it.
- **Players:** the sleep timer menu, Escape, shuffle order, clearing the queue, Watch again and marking the last track or audiobook part as played all work as they should.
- **Admin:** tasks and library scans no longer stay on "Running…", bulk Edit permissions changes only what you changed, masked keys are no longer damaged when you type next to them, and single sign-on errors show as messages.
- **A lighter server:** less code, and Admin → Users loads with 3 database queries instead of one per user.

**Smoother DJ sets, choosable notifications and playlist covers in 1.0.20**

- **DJ sets stay in tempo.** Play as mix and Your DJ pick the next song close to the current tempo (half and double time count as close), so sets no longer jump from slow to fast.
- **Mixes happen at the right moment.** A transition starts in the last quarter of the song that's ending and lands in the first quarter of the next one, at a phrase or 8-bar line: out of a breakdown or outro rather than mid-drop, into the next song's intro or drop.
- **Choose your notifications** in **Settings → Notifications** (web and app): new episodes of shows you follow, new movies, new series, new music, new audiobooks, requests and reported problems. New music and audiobooks are off until you turn them on. You only hear about titles you can watch or listen to.
- **Playlists get covers.** Playlists without artwork, imported ones included, get a cover made from their first albums, their name and a colour of their own. A cover you chose is never replaced.
- **A back button on wide screens** in the web app's top bar.
- **Beat detection works in the standalone build.** The "Beat This!" beat model now runs in the standalone Windows, macOS and Linux downloads too, not only the Docker and Node installs. The phone and TV apps benefit as well: their mixes use the server's beat and phrase analysis.
- **OpenRouter (free models) works again.** The preset now uses OpenRouter's free model router; providers still on the withdrawn Llama 3.3 free model are moved to it automatically.

**Cleaner imports in 1.0.19**

- **Importing from Emby, Jellyfin or Plex no longer adds empty playlists or collections**: one is only made when something in it is in your libraries. Empty ones made by an earlier import can be deleted from the Playlists page.

**Radio, club-set DJ and damaged-track reports in 1.0.18**

- **Radio in the phone app.** Start a radio from a song, an album, an artist or a whole music library, or choose a genre, mood, beat and decade. **Random play** shuffles the library (or one genre) with plain track changes and no DJ blends.
- **Your DJ plays like a club set.** A session starts in one kind of music (EDM & dance, hip-hop & rap, Latin & reggaeton, manele, a decade, club or driving music…) and stays there. **Switch it up** moves to a different set each time instead of going back and forth between the same two.
- **Better mixing on phones.** Transitions no longer all sound like the same smooth blend: bass swaps, echo outs, filter sweeps and fades now each sound different, and they vary from one track to the next. **Previous** goes back to the previous song during a mix instead of restarting the current one. iPhones no longer stutter after a long mix (this part needs the new app version).
- **Now Playing on phones scrolls.** Scroll down for the whole Up Next list, the full visualiser or the lyrics. Up Next always starts at the song that's playing, during DJ play too.
- **Report damaged tracks with one tap** on Now Playing, in the app and on the web; tap it again to cancel a report made by mistake. Admins get the list under **Admin → Damaged tracks**, can add files the server couldn't read, and can delete the selected tracks from disk after confirming. Only files inside the library's folders are deleted.

**Plex sign-in fixed in 1.0.17**

- **Signing in with Plex works again** in Import playlists and Import my watch history. The "Open the Plex sign-in page" link used to end with "We were unable to complete this request". Now it signs you in, and you can still type the 4-character code at plex.tv/link on any device instead.

**Playlists by kind, Top 10 numbers in the app and new music for new listeners in 1.0.16**

- **Playlists are kept apart by kind.** Playlists now has tabs for Music, Podcasts, Audiobooks and Other media, in the web app and the phone and TV apps. "Add to playlist" only offers playlists of the same kind, and a new playlist takes the kind of what you add first. Existing playlists are sorted by what most of their items are.
- **Top 10 shows its numbers in the phone and TV apps**, the same big outlined numbers as on the web.
- **New listeners get new music.** Until you've liked songs or played a few, Made for you and Your DJ start from the music most recently added to the server and most recently released, instead of waiting for a listening history.

**Your own artwork for more movies in 1.0.15**

- **Movie folders with a dot in their name** ("Guardians of the Galaxy Vol. 2 (2017)", "U.S. Marshals (1998)", "J. Edgar (2011)") now use the poster, backdrop, logo and movie.nfo in that folder, instead of the online artwork. Watch history is kept. They update at the next library scan.

**Security fixes in 1.0.14**

- **Pictures**: picture addresses can no longer be worked out from file names, so photos and other artwork from your folders can't be opened by guessing. Apps pick up the new addresses by themselves.
- **Subtitles**: a downloaded or sidecar subtitle file that is not really a subtitle is refused instead of being opened.
- **Signing in on the home network**: profiles without a password are only offered on the server's own page, reached by its IP address, a home-network name (such as nas.local) or the public address set in Settings. Other names ask for the password. A new server can only be set up from its own page.
- **Limits**: a podcast keeps its newest 5,000 episodes, and importing your history from your own Plex, Jellyfin or Emby server reads a bounded amount of data.
- **Library links**: on Windows, links to hidden account folders, administrative shares (C$) and device paths are blocked; on macOS, links to system folders and ~/Library are too.
- **PIN**: setting or changing a PIN now asks for your current password, so someone at an unlocked session can't set a PIN of their own. A password reset link also clears the PIN.
- **Server files**: on Linux and Docker the database and backups can only be read by the account Vibe runs as.
- **Docker installer**: with Caddy, nginx or a Cloudflare tunnel, Vibe now only believes client addresses from that proxy, not from any container on the same Docker network. Run the installer with --upgrade to apply it.

**Artwork fixes in 1.0.12**

- **Artist pictures fill in by themselves**: artists and albums without a picture are now asked for one again, after a day, then less and less often. Libraries fetched before Deezer's artist photos came in catch up over the next few days.
- **Albums credited to several artists** ("J Balvin; Bad Bunny") show the first artist's picture from your library until a picture of their own is found.
- **Posters on Windows**: artwork saved next to your media shows again when the folder's letter case differs from the library path.
- **New media is found again with Automatic or scheduled checks**: a restart no longer makes the server miss what changed while it was off.

**Bring your playlists from other services in 1.0.10**

- **Import playlists** from Spotify, Tidal, YouTube / YouTube Music, Deezer or Plex, or from an export file (Spotify account data, Exportify, TuneMyMusic, Soundiiz, Google Takeout, CSV, M3U, XSPF). Go to **Playlists → Import playlists**. Your **Liked Songs** can come too.
- **Each song is matched to a song in your library.** Songs the server doesn't have are skipped and listed, so you can download the list. Songs that aren't a sure match (another version, only some artists match) are added and shown under **Check these**.
- **Importing again tops the playlist up**: only songs that are new at the source are added, and songs you removed don't come back.
- **Your sign-ins are never saved**: MediaMax reads your playlists and forgets the sign-in within 30 minutes.
- **Admins**: Deezer and YouTube links, Plex and files work straight away. Sign in with Spotify, Tidal and Google needs a free developer app for each; **Admin → Server settings → Playlist import** walks you through it.

**Posters, artwork and new media in 1.0.9**

- **Poster overlays**: ratings and badges on posters, set up per profile in **Settings → Display → Poster overlays** with a live preview. Turn ratings and badges on separately.
  - **Ratings**: up to four sources in your order (IMDb, Rotten Tomatoes, Metacritic, TMDB, Trakt, Letterboxd and more), at the top or bottom, as a bar, blocks or minimal. A title with no score from a source you picked can show its next rating instead.
  - **Badges**: NEW, resolution, HDR, Dolby Vision, Atmos, video codec, audio format, channels, age rating and edition, in the order you pick, in any corner, in three sizes.
- **Change artwork**: **Admins** pick a title's poster, backdrop, logo or thumbnail from everything TMDB and fanart.tv have, under **More → Change artwork**. The picture you choose stays when metadata is refreshed.
- **Artwork for titles that have none**: titles without metadata show generated artwork in their own colour. **Admins** can run **Generate missing thumbnails** to make posters from a frame of the video. Real artwork replaces both once metadata is found.
- **Covers for every Made for you mix**, Liked Songs and New releases.
- **Metadata that failed to load is asked for again**: when TMDB is down or busy, titles are no longer left without metadata for good. The new **Fill in missing metadata** task tries again, less and less often.
- **New media on network drives is found sooner**: mapped drives, mounted shares, WSL and Docker Desktop folders are now checked on a schedule (every 15 minutes, as often as every 5), where live watching misses changes. **On Windows**, network shares are also watched live, so new media shows up within a minute.

**Songs recognised by how they sound in 1.0.8**

- **Radio and mixes match songs by how they sound**: each song is now measured much more richly (timbre, rhythm, harmony, voice and dynamics), and radio, Endless, Play as mix, Your DJ and More like this use it to find songs that really sound alike.
- **Songs with no genre get a style learned from how they sound**, so they land in the right kind of music. **Genres you or your tags set are never changed**: the genres shown in your library stay as they are, and a learned style never replaces a song's own, album, artist or online genres.
- **Christmas songs without tags are recognised by their sound only once the learner proves accurate** on your tagged songs. **Admins** can follow the learner under **Learner accuracy**, which says *not yet* until there are at least 200 tagged songs in at least two genre families, some of them with their own or online genres.
- **It all happens on your server**: nothing is sent anywhere.
- **The first analysis after the update measures your existing songs in the background**, a few thousand per run, so a large library takes a few runs. **Admins** can follow it in **Admin → Server settings → Metadata → Music identification**.

**Beat detection with AI in 1.0.7**

- **Optional: the Beat This! AI model** finds the beats and the first beat of each bar more reliably than the built-in analysis. It helps most with hip-hop, drum and bass and songs with loud off-beat hi-hats. Automix and DJ mixes then line bars up on the right beat.
- **Admins** turn it on in **Admin → Server settings → AI DJ → Beat detection**. It downloads about 83 MB plus the native AI runtime and runs in the background, about 10 seconds per song on 4 CPU cores. Mixes never wait for it.
- **Karaoke settings**: the model card no longer shows squeezed into a narrow column.

**Smoother Automix in 1.0.6**

- **Bass swaps are smoother** in the web player's Automix and in DJ mixes. The two basslines now cross over a bar or two instead of switching all at once. The outgoing bass also stays faintly under the new one instead of cutting out.
- **The Crossfade setting now works in the phone and TV apps** when Automix is off. Before, they ignored it.
- **Crossfades fit the songs.** When two songs can't be beat-matched, Automix crossfades for about 6 seconds between similar songs. Songs that differ in key, energy, tempo or loudness get 2–4 seconds.
- **Automix keeps songs whole.**
  - It skips at most 10 seconds of the next song's intro.
  - It leaves at most 20 seconds of the current song unplayed.
  - The current song plays at least half its length (or 30 seconds) before the mix starts.
  - At least 10 seconds of the next song plays after the mix.
- **The phone and TV apps** can only change volume, so their Automix now uses short, clean crossfades instead of imitating EQ effects. Two full basslines no longer play together for long.

**Songs recognised by sound and by name in 1.0.5**

- **Radio, mixes and Your DJ know your songs better**: each song's genres and similar artists are looked up on MusicBrainz, ListenBrainz and, when the server has a Last.fm key, Last.fm, so songs with missing or vague genre tags still land in the right kind of music. The genres shown in your library don't change.
- **More songs are identified by sound**: with an AcoustID key and automatic identification on, every song without a MusicBrainz id is identified, not only untagged ones. Songs with artist and title tags keep their title.
- **Only song identities are sent**: sound fingerprints, MusicBrainz ids, artist and title. Nothing about you or what you play.
- **Admins** can turn it off, see its progress or run it now in **Admin → Server settings → Metadata → Music identification**.

**Music that stays in style in 1.0.5**

- **Radio, Endless and Your DJ stay in the kind of music you started from**: a rock radio no longer jumps to dance or drum and bass. They only widen to close styles when your library has too few songs of that kind, and **Switch it up** in Your DJ changes style on purpose.
- **Christmas songs play only when you ask for them**: not in radio, Endless, Daily Mixes, Discover Weekly or the **Mix** button on a whole library, folder, artist or genre. Ask the DJ for *"Christmas music"*, start a radio from a carol, or play an album or playlist. From 1 December to 6 January a **Christmas Mix** appears in **Made for you**.
- **Mix** plays in runs of the same style.
- **Admins** can correct a mistake with **Christmas music** in the edit dialog of an album or song.

**Detecting new media in 1.0.4**

- **New films and episodes on a network share show up within minutes**: folders on `\\server\share` paths and Linux network mounts are checked every 15 minutes by default (it was 6 hours), and you can go as low as 5 in **Admin → Storage → Poll every (minutes)**. A value you saved before is kept, so lower it there if it's still 360.
- **Each check scans only the folders that changed**, not the whole library, so it doesn't slow down whatever is playing.
- **A library folder that couldn't be reached when the server started** (NAS asleep or offline, drive not mounted yet) is tried again every few minutes and scanned once it's back. Before, it wasn't watched until the next restart.

**Privacy and security in 1.0.3**

- **Hosted AI services need your permission**: when your server uses a hosted AI service (such as OpenAI or ElevenLabs) for Ask, the AI DJ or recaps, the phone and TV apps ask before it receives your questions, DJ requests and the titles you play. Change your answer any time in **Settings → AI services**. AI that runs on the server or your home network works as before.
- **Ask sends your question when you press search or Ask**, not while you're still typing.
- **Servers on the internet need HTTPS** in the phone and TV apps. On your home network, the app asks before it connects without encryption.

**Security fix in 1.0.2**

- **Windows, tray app mode**: only the Windows account that runs Vibe (and administrators) can now open its data folder. Setup used to let every user of the PC read and change it, including the database with password hashes and provider keys. Updating fixes the folder's permissions by itself.
- Started from another Windows account, the tray app now says which account Vibe is set up for instead of trying to start a server that can't open its data.

**Also in 1.0.2**

- **Single sign-on works again in the phone app**: signing in with your server's SSO button (Authentik, Keycloak, Google…) failed since 0.9.21.

**Security fixes in 1.0.1**

- **Linking a TV or phone with a code** now shows which device is asking and whether it is on your home network before you approve it, so a code someone sends you in a link can’t quietly sign their device in to your account.
- **Changing or resetting a password also removes the PIN**: set a new PIN afterwards in **Settings → Security** if you use one.
- **Tighter limits on links and API keys**: a media link (the `token=` in a stream’s address) can only play media, and changing single sign-on, the sign-in screen or remote access needs an administrator signed in on a device, not an API key.
- The phone and TV apps no longer send your sign-in to an IPTV provider when a live channel plays straight from it, and imports, podcast media and DLNA requests are checked more strictly.

**Picture**

- **HDR looks right everywhere**: seek-bar previews and episode thumbnails of HDR films now have their real colours instead of a grey, washed-out look.
- **Choose how HDR is turned into SDR**: eleven tone-mapping curves (BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094, Hable, Reinhard, Möbius and more), with a different one per HDR format if you like.

**Subtitles**

- **Subtitles burned in on the GPU**: when a device can't show a subtitle track itself, Intel, AMD and NVIDIA graphics now draw it into the picture without the video leaving the GPU, so 4K films play smoothly. Blu-ray subtitles also fill a 4K picture properly now.
- **Bitmap subtitles become text**: Blu-ray, DVD and DVB subtitle tracks can be converted to text, so devices that can't draw them get clean text instead of burned-in pictures (needs Tesseract on the server).
- **Swear-word filter and word replacements** for subtitles, per profile, on by default for Kids profiles (**Settings → Subtitles**).

**For admins**

- **Several GPUs**: **Advanced** transcoding mode lists GPUs in the order to use them, each with its own limit, encoder settings and conditions (HDR only, some codecs, users or libraries…), with load balancing and fallbacks when one fails. The same GPU can be listed twice with different settings.
- **Other computers' GPUs**: pair a Windows, Linux or Mac computer as a **remote worker** and its GPU transcodes for this server. It reads films from the server, so no shared folders are needed, and if it goes away mid-film the stream carries on.
- **Detect transcoding hardware** is now a scheduled task that tests again by itself when GPUs or drivers change, and it also tests subtitle burn-in on the GPU.
- The dashboard shows which GPU runs each transcode, the tone-mapping curve, and where subtitles are burned in.

**Since 0.9.0**

- **Theme songs on Android TV**: the Android TV app now plays a movie's or show's theme song quietly on its page too, and stops when you start playing or leave the page. Turn it off in **Settings → Playback → TV**.
- **Your own metadata comes first**: `.nfo` files and the artwork in a title's folder (`poster.jpg`, `fanart.jpg`, `logo.png`…) now always win over online metadata, on every scan, and online providers no longer overwrite what an NFO says (fields you lock still win over both). An NFO or picture added after the first scan is picked up by the next scan or by **Refresh metadata**, which now reads the folder again first.
- **Theme songs and backdrop videos**: a movie's or show's page plays its theme song (`theme.mp3` or a `theme-music` folder) quietly, and its backdrop video (a `backdrops` folder) silently behind the page. Each can be turned off in **Settings → Display**.
- **The remote works in the TV player**: on Samsung, LG and Hisense TVs, Up or Down now brings up the player's controls and the arrows move between them, so you can reach **Audio & subtitles**, quality and the other buttons (before, Up and Down changed the volume and Left and Right always skipped). OK pauses and shows the controls, and Back hides them before it leaves the player. A title in **Continue Watching** now opens its page with **Resume** selected and the audio and subtitle choices next to it, instead of starting straight away.
- **Lighter pages on TVs**: on Samsung, LG and Hisense TVs, posters and artwork now load as they come near the screen instead of all at once (older Samsung TVs used to fetch every image on the page), the TV guide and Live TV load channels in smaller batches, and Home, libraries and search send TVs only what their cards show. Home loads about half as many images when it opens, and the TV guide about half the data.
- **A lighter Home on TVs**: Samsung, LG, Hisense and Android TV get a shorter Home (the featured slideshow, Continue Watching, Next Up, what's new, Live TV and recommendations, with fewer titles per row), so it opens faster and the remote moves smoothly. The featured slideshow now moves on by itself on TVs too. Phones, tablets and computers keep the full Home.
- **Smoother remote navigation on Samsung, LG and Hisense TVs**: the quick-view card now waits 2.5 seconds before it opens, opening and closing it no longer stalls the TV, and Left/Right with it open go to the next title instead of into the card. Moving through a big library stays quick however many posters have loaded, and presses made while the TV was busy no longer pile up and jump several titles at once.
- **Streaming bandwidth on the Overview**: **Admin → Overview** shows what the server is streaming now (home network and remote), with a 24-hour chart, and each stream in **Now playing** shows the bandwidth it uses and the viewer's connection speed. Select a stream's title to open it.
- **Trailers in Discover**: films and shows in Discover have a **Trailer** button, so you can watch the trailer before you request them.
- **Normal or DJ mix**: the music player has a visible switch between normal playback and the DJ mix (crossfades and beat-matched transitions), on the Now Playing screen.
- **Equaliser** for music in the web app and on TVs (**Now Playing → EQ**), with presets and your own settings, kept per device.
- **Arrange your channels**: each profile can put Live TV channels in its own order (**Live TV → Arrange**); the channel list, the guide and Home's Live TV rows follow it on every device.
- **Explicit tags for music**: songs and albums marked explicit show an **E** badge in the app, the mini player, the lock screen, CarPlay and Android Auto. Vibe reads it from the files' tags and from Deezer.
- **Deezer for music artwork and details**: free and without a key, it adds artist photos, large album covers, genres, labels and release dates. It is on by default (**Admin → Metadata**); the first scan after updating reads music tags again.
- **Radio in the mini player**: radio stations from an HDHomeRun or a playlist play in the music mini player like a song, and are listed in CarPlay and Android Auto (**Music → Radio**). Phones and tablets need the app update for CarPlay and Android Auto.
- **Kids profiles skip explicit music**: songs marked explicit are hidden from kids profiles and never play, in albums, playlists, mixes and radio. Any profile can turn **Skip explicit music** on or off in its profile settings, and admins choose the default for new kids profiles (**Admin → Users → Profile settings**).
- Remote workers only run the commands a transcode needs: their command check was tightened twice (update the workers too, not just the server), and libplacebo tone-mapping now works on them.
- A worker that reconnects after a network blip no longer leaves its films stuck; they carry on on the next entry.
- With several GPUs, a fallback from one entry to another keeps playing on every device (HEVC is never sent in a format the player can't read), and HEVC on a remote worker's GPU is offered to devices that can play it.
- The swear-word filter no longer hides ordinary words ("curve", Romanian "arse").
- Films from Live TV sources in MKV or TS play with their picture and full length: they are checked once on first play instead of being taken for audio.
- Subtitle files in older encodings (Windows-1252, ISO-8859) keep their accented lines.
- The swear-word filter and word replacements also apply on Cast and in the app's Vibe player.
- A paused film no longer keeps the server encoding to the end; switching quality starts where you are; a stopped stream answers at once instead of after 45 seconds.
- Pairing a remote worker from the server's own computer shows its network address, not "localhost"; Copy works on plain-http pages.
- Renaming or moving a film or show folder keeps everyone's watched state, resume points, favourites, My List and collections.
- Library scans: scene-named episodes ("S01E05.720p") get their real titles, year-less films in a shared folder are separate films, a show called "Extras" or a "Shorts" folder of films are no longer hidden, and a show split across two library folders is one show.
- The Watched filter and Last played sort work for shows; Random no longer repeats titles while scrolling; collections count only what each profile may see.
- Live TV: a provider's empty reply no longer wipes the channel list (with your numbers and names) or its films; new series episodes from those sources appear; programmes without an end time stay in the guide.
- Recordings: a stream that drops mid-way is resumed and joined instead of being saved short; the same programme on two channels records to two files; channel-specific series rules find all their airings.
- Compilation albums stay one album; podcast titles show their apostrophes.
- **Español, Français and Italiano**: the interface is now also in Spanish, French and Italian (**Settings → Display → Language**), and Romanian can be picked as the preferred subtitle and audio language.
- **Every screen in your language**: more than 100 places that still showed English words in Spanish, French, Italian and Romanian (playlist and collection screens, library counts, request quotas, cast and crew roles, the player's stats, device lists, CarPlay and Android Auto headers, error messages…) are now translated, and sentences are no longer stitched together from English pieces.
- **Help in your language**: every Help Centre article is now in Spanish, French, Italian and Romanian too, and search works in your language.
- The player's **Why** line (in *Stats for nerds*) and the admin dashboard explain transcoding in your language, and the "Server offline" page speaks it too.
- Device names no longer mix languages: browsers sign in as e.g. "Chrome · Windows" (existing ones are renamed on update).
- Admin pages speak your language too: the hardware detection report, each stream's details on the dashboard, import progress, download status, and these release notes.
- **Subtitles named with a language** ("Film.English.srt", "Subs/English.srt", "Subs/2_Romanian.srt") are recognised, so your preferred subtitle language turns them on (before, they were offered but never chosen automatically). Rescan the library to pick them up.
- **Choose audio and subtitles before you press Play**: a movie or episode page has audio and subtitle pickers next to Play (web, TV and the phone app). *Automatic* shows what your preferences would pick.
- **Start radio** from the song that's playing works in large music libraries (it failed with "No playable tracks for that seed").
- **Made for you**: Daily Mix 1–4 and On Repeat every day, Discover Weekly on Mondays and New on {{product}} on Fridays, made from what each person plays and likes. They are private and read-only, and show in a **Made for you** row on Home, on the music library page and in Playlists; new listeners see how much more listening unlocks each one. The row is on by default; admins can hide it in **Branding studio → Home rows**. See [Liked Songs, shared playlists and Made for you](help:made-for-you).
- **Liked Songs**: every song has a heart (track lists, music player, Now Playing, queue), and the songs you like gather in a **Liked Songs** playlist, newest first, at the top of your playlists.
- **Share a playlist** with everyone on the server with **Share with everyone** on its page. Playlists stay private until you do (admins can't see them either). You can now rename your playlists and reorder their songs (drag, or **Move up** / **Move down**), and anyone can **Save a copy** of a shared or made-for-you playlist. Subsonic apps see shared playlists as public.
- **Radio from your whole library**: **Start radio**, Your DJ and mixes now pick from every song you may play, not from part of a large library.
- **New releases** (Fridays): new albums, EPs and singles from artists you listen to that the server doesn't have yet, each with a **Request** button that shows **Requested** and then **Available**.
- Update the phone and TV app to get the hearts, Made for you, New releases and the playlist sharing buttons; shared playlists, Liked Songs and the new radio already work with the current app.
- **Now Playing fits small phones**: on small iPhones the play, pause and skip buttons no longer fall off the bottom of the phone app's Now Playing screen; the artwork shrinks to make room.
- **Downloads per person**: on a shared phone or tablet, each person and profile sees, plays and deletes only their own downloads, and their offline progress is sent under their own account. Downloads made before this update go to the account owner, never to a Kids profile.
- **Phone and TV app fixes**: no crash when the app is opened from a link while closed; music stops when you sign out or switch profile; the TV remote no longer starts hidden music; connecting a Chromecast keeps paused music paused; Now Playing fits landscape phones and iPads; lists refresh after you change something; the mini player no longer covers buttons; the TV guide header fits small phones; long translated labels wrap; the app reconnects by itself after being offline.
- **Web fixes**: movie and episode pages fit phone screens again when the audio and subtitle pickers show; the song menu (⋯) is visible on phones and reachable with a TV remote; the login error is translated.
- **Recordings and Subsonic**: series rules only record channels their owner may watch and stop when the owner loses permission; Subsonic apps can no longer download when downloads are off; podcast feed controls show only to whoever may manage the feed.
- **iPhone Duo and foldables**: the iPhone app is now built with the iOS 27.1 SDK, so it fills both screens of the foldable iPhone instead of running in a small letterboxed window. Layouts follow the window's width and height, so the short outer screen, unfolded Galaxy Z Fold and iPad split views get the right layout. Large screens get a side navigation rail, Now Playing fills the screen, and the video player keeps its controls off the fold when the phone is half-folded.
- **Easier to use**: bigger tap targets, full VoiceOver and TalkBack support (including seeking audiobooks and podcasts), clearer colours in every theme, a "Match system" light/dark option, labels under the action buttons on title pages, and no screen content under the camera or notch in landscape.
- **Video player**: double-tap the left or right side to skip 10 seconds; brightness and volume swipes no longer clash with the system gestures; the skip-intro button never covers the controls.
- **TV**: larger text and safe margins for TVs that crop the picture edges.
- **Android**: the keyboard no longer covers sign-in and pairing fields, folding a phone keeps your place, and the back gesture shows its preview.
- **CarPlay and Android Auto in your language**: the car screens (Up Next, loading and error messages, skip and speed buttons) now follow the app's language in English, Romanian, Spanish, French and Italian.
- **Android Auto privacy**: only Android Auto, the car's media centre, Google Assistant, Bluetooth, the lock screen and other trusted system controllers can browse your library from the car service; other apps can still pause and play but see nothing.
- **Sign-in messages translated**: "Too many attempts" and "Account locked" messages now appear in your language on the web and in the phone and TV app, with how many minutes to wait.
- Every client is limited to 1,200 requests a minute (far above normal use); see `MEDIAMAX_RATE_LIMIT`.
- Release notes moved here from the pop-up that appeared after an update.
- Years read "2026" everywhere, not "2,026".

See [Hardware transcoding and Detect hardware](help:admin-transcoding) for the details.
