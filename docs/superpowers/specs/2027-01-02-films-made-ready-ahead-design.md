# Ready films: films and episodes converted before somebody presses Play: design

Date: 2027-01-02 · Status: written and checked by two readers, the way is decided by the owner, the details wait for
their yes · Step 4 of 4
(server fixes, Vibe Worker app, apps and workers elsewhere, **films made ready ahead**)

Each thing here has one of three marks. **[owner]**: decided by the owner. **[shown]**: shown to the owner, who hasn't
objected, so it is still a proposal. **[my call]**: settled by the writer, and open to a no. A mark at a heading counts
for all below it that has none of its own. Starting values that the builder may move are marked *(start)*. "The apps
design" is `2027-01-02-apps-elsewhere-design.md`; what it says about whole and missing files holds here too.

## In short
When a device can't play a film as it is, Vibe converts it while it is watched. With this, Vibe can do that work
earlier, when nobody is watching, and keep the finished film for a while. At Play it runs like any converted film, but
no computer has to convert. By itself Vibe makes the next episode of a series that somebody is watching, if it would
have to be converted for them. For everything else there is a button, *Get this ready*. It is off until an admin
switches it on, and the page first shows how often Vibe converted in the last month, so that each home sees whether it
is worth it.

A film is kept in the same 4-second parts in which converted films are sent today. So today's players, TVs and older
apps play it without an update (Roku after a trial of its own). A trial with the present code confirms it (below).

## Why
**[owner]** Way 2, "Ready streams": whole films and episodes, converted ahead and kept as finished parts in a folder of
Vibe's own. And for the whole programme: "Vibe should be flexible though and allow for all scenarios", with PCs with
and without graphics cards, smooth and fast playback, and light use of the hardware.

A film that is converted starts within about 2 seconds already, and the next episode is begun while *Up next* is on
screen. So a faster start isn't the point. What a ready film really gives:

| Today | With a ready film |
|---|---|
| 4K HDR without a graphics card runs at about playing speed or below (measured: 1.07 times to Full HD, 0.46 to 4K) | Plays smoothly, however slow the PC that made it |
| More viewers than the computers can manage: a smaller picture, or *The server is busy* | Needs no place at any computer |
| A PC has to be on and working for as long as somebody watches | It worked once, at a quiet time |
| A skip far ahead takes about 2 s | No wait for a converter |

## The trial
Done on 2027-01-02 with 1.0.69 as it is, on Linux with 4 cores and no card: a real server with its real routes, FFmpeg
6.1, films of 5 and 15 minutes in 720p and one of two hours in a small picture, and Chrome with hls.js. The only help
from outside: the folder of the new conversion was filled with the kept parts before it looked. **Yes: a film whose
parts all lie there plays to its end, and no converter starts.**

| Tried | Seen |
|---|---|
| All parts there, from the start, the middle and the last part, and for two viewers at different places | The answer to Play came in 11 ms. All parts came as they were kept. FFmpeg as a player read the film to its end, Chrome played and skipped without an error or a lost picture. No converter |
| Work for 320 s of film | 108 s of processor time to convert it, none for a converter when it is ready |
| A gap of six parts, 80 s ahead of the viewer | One run, for the gap only, at once and long before the viewer gets there |
| Only the first 100 of 225 parts there, viewer at the start | The converter was ended again at once, as it was more than 3 minutes ahead. It had made nothing after 18 s, and began only when the viewer was at part 82. So a slow computer gets **no** head start without a new rule (see "Only the beginning is ready") |
| A film of two hours, all 1,800 parts there | 1,800 questions to the folder, one after the other: 9 ms on this disk. With 2 ms for each answer it was 3.9 s, and the server did nothing else meanwhile |
| An empty part | It alone is made again |
| Ended in the middle, continued by a new conversion | The end took 3 ms. 25 parts were kept, the second run began at part 25. Chrome played across the seam |
| An inner reader that asks for one part after the other | The whole film is made in one go, 9 times as fast as it plays. No new kind of run is needed |
| Parts read from the kept folder itself, without links | 80 of 80, and the session's own folder stayed empty. Links work only on the same drive (`EXDEV` else) |

What stands in the way:

1. **Play asks for a computer first.** With the server at its limit a ready film was refused (503) for a device that
   hadn't been playing it. It has to go past that question.
2. **A start at which nothing is missing** works, and better than feared: the film counts as no conversion and takes no
   place, so a second viewer got the only one. But the dashboard knows nothing of how the film was made.
3. **The folder of a conversion goes when it is closed.** So the parts stay in the kept folder and are read there.
4. **Parts with a header of their own** (`fMP4`, needed for Dolby sound kept as it is) got no answer: Vibe looks for the
   header under the name of a run, and there was none. With the header under both names it expects, they played.
5. **In *Auto*** it played too, but there parts in up to four sizes are expected. A ready film has to be offered in one.
6. Every conversion at work counts when a viewer's computer is chosen. Work without a viewer must not.
7. **The folder is looked through at the start.** That is fine for a few parts on a local disk, but not for a whole film
   on a network drive. Play must not do it.
8. **A ready film counts as one that gives a place back** when the same device starts its next title. It never had one.

Not tried: Windows, TVs, phones, graphics cards, HEVC, 4K, a film of full length in its full size.

## Goals
- **[owner]** Whole films and episodes, played as an ordinary converted stream by today's players.
- **[shown]** Whoever is watching always comes first: a Play finds the computers as if no film were being made ready.
- **[shown]** Off until switched on, and before that the page shows whether it is worth it.
- **[my call]** Nobody has to understand codecs. One switch, one folder, one number of GB, one button.
- **[my call]** A ready film has the same picture size, sound and language that its viewer would have got by converting.
  In doubt Vibe converts as today. Two exceptions: a device that may get far more than the preset bitrate gets Full HD
  at the preset, and in *Auto* the size doesn't change without a short break.
- **[my call]** The admin sees what was made and how much of it was really watched.

## Non-goals
- **[my call]** A better start for films that play as they are, or that are only repackaged. They need nothing.
- **[shown]** Real files for phone downloads. They could follow: the parts can be joined without converting again.
- **[my call]** 4K or HDR versions (18 GB for a film), HEVC at first, several languages in one version, Live TV, music,
  *Play To* and DLNA. *Play To* and DLNA convert on a path of their own.
- **[my call]** Waking PCs that sleep. Helpers elsewhere (see "What it leaves to the apps design").
- **[my call]** Guessing from tastes. Later, each by itself: "recently added", downloads, HEVC, beginnings only.

## Anti-goals: these would mean failure, even if it technically works **[my call]**
- Somebody waits, is refused or gets a smaller picture because a film was being made ready, or because the folder of the
  ready films doesn't answer.
- A drive runs full, above all the one with Windows or Vibe's database on it, or a download or a recording fails because
  ready films take its room.
- An old cut, the wrong language or a deleted film plays.
- An original is changed, moved, hidden or deleted, or a ready film shows up as a second version of it.
- A family PC runs all night, or a laptop is empty in the morning.
- Hundreds of GB are made that nobody watches, and nobody notices.

## The scenarios **[owner]** that they are covered, **[my call]** how
| Home | What it gets | What it can't have, and why |
|---|---|---|
| One weak server PC, no card | The most. Made at night, however slowly: a 45-minute episode at half playing speed takes 1½ hours | Many titles: one at a time. The PC has to be on in the chosen hours, as Vibe doesn't keep it awake |
| One strong server PC, no card | The next episodes and wishes of a day in one night | – |
| One server with a card | Made in less time, with little processor work. Mostly useful when several watch at once, or the PC should rest | Its need is small, and the page says so |
| With helper PCs | The server can rest: each PC has a switch for "gets films ready" apart from "helps viewers" | Helpers can't draw text subtitles into the picture. Such a film is made on the server |
| A NAS as server | The same. Helper PCs make the films, they lie on the NAS. Its disks are woken for a wanted title in the chosen hours. In Docker the folder has to be one that the container was given, and Vibe checks that | On a small NAS alone 4K HDR can take several nights, or is left (see "Too slow") |
| Little space | A limit from 10 GB on: three episodes | Films and a long list |
| Only a system drive | Possible, chosen knowingly, and 50 GB *(start)* always stay free there | – |
| Several people, devices and languages | One version that fits all when possible, else one for each need. The list says for whom | Each further version costs its space again |
| Picture subtitles drawn into the film | Made with one in the same language, if this person mostly has one drawn in on that device | Another subtitle of that kind: converted as today. Text subtitles are always free to choose |
| 4K HDR | Full HD in ordinary colours, as converted films are today. A TV that plays the original gets the original | HDR in the ready film. 4K picked by hand converts the 4K file, as today |
| Away from home, slow line | A smaller version within that person's limit (4 Mbit/s: 720p), if that device was away for its last two plays. The server sends it without converting | A size that changes with the line during the film. If it gets too slow, the film starts again smaller, converted |
| Jellyfin apps | The same at Play, because the film is a converted stream and no other file. No app update | The button, which is in Vibe's own apps |
| Roku | The same, once a real Roku has shown that it works (see "In *Auto*"). Until then it converts as today | The button |
| A laptop that is often asleep | Works in pieces: what is finished stays, and it goes on at the first missing part. Never on battery | It isn't woken |
| A home where nearly nothing is converted, or whose devices play every original | The page says: "Ready films would hardly help here." It stays off. If it is on, nothing is made, and the button says why | – |
| Helpers in another place | Nothing in this design: a 4K film of two hours is about 54 GB over the home's upload | See "What it leaves to the apps design" |
| Nothing is to be built or stored by Vibe | Way 0: a second Full HD version fetched by Radarr. Vibe picks that by itself already | – |

## Constraints **[my call]**
- Older Vibe versions, phone apps, TV apps and the Vibe Worker of 1.0.69 go on working. The database only gets
  additions.
- Decisions of 2026-12-22 that stay: 1080p is enough, also on a 4K screen; 4K picked by hand is converted from the 4K
  file; a file that an app names always plays. The rule that no conversion runs at full speed to the end was made for
  films being watched. This design adds the one exception, and it gets an entry in `docs/decisions.md`.
- "Prepared" in code, log and dashboard means the two parts made just before Play. In code this is called **larder**.
  People read "ready" and "getting ready", always with for what: "Ready for Living-room TV". "Ready to watch" already
  means that a request has arrived. No new dependency.

## Approaches
| Way | Good | Bad |
|---|---|---|
| 0. Build nothing; Radarr fetches a second version | Best picture, no computer time | A second Radarr, 5 to 15 GB a film. No help on a slow line |
| 1. Only the beginnings | 0.3 GB for 5 minutes, made in no time | A PC still converts while you watch. 4K HDR at 0.46 times speed would need the first 65 minutes of a two-hour film |
| **2. Whole films as parts [owner]** | No computer at Play, all TVs without repackaging, subtitles and chapters stay those of the original, no wrong version can slip in | About 7 GB a film, for one language. Many small files: 1,800 a film |
| 3. Real files beside the originals | Also for downloads and switching the language | The most to build, quietly worse versions possible, twice the space on some TVs |

**Way 1 as a "small" setting [shown] is left out [my call].** It would be cheap to build, as a film that is half ready
plays from what is there anyway (see "At Play"). But it is one more thing to choose, and it gains little over today's
start, while PCs that are too slow need far more than a beginning. It can follow as one number if somebody asks.

## Calls I made for you **[my call]**
| # | Call | Instead of |
|---|---|---|
| 1 | One question decides everything: "What would happen if this person pressed Play on that device now?" Vibe asks its own rules for Play, with the last request of that device. The question goes through every step of a start, and begins nothing | A second set of rules about devices |
| 2 | One folder and one table of its own | Rows among the media files, which some 120 places in the code read, and which a scan clears |
| 3 | A ready film is read where it lies. Play neither copies nor links it | Links, which need the same drive |
| 4 | Making ready isn't a viewer: it is asked last, never counted, and ended at a Play instead of paused | A pause keeps the card, the memory and, on Windows, the film's file in use |
| 5 | "I don't know how much room there is" counts as "no room" | The present helper function, which takes it as endless |
| 6 | Play never looks through the folder. The table says what is there | Asking for each part, which holds up everybody on a slow drive |
| 7 | When the drive runs short, ready films give way by themselves, except *Keep*. They can be made again | Downloads and recordings that fail for lack of room |
| 8 | Two additions beside the one table: how a play went is noted in the play history, and the last request of each device in the settings store. The first is needed because today nobody can say *why* something was converted, or on which single device | Guessing both |

# What people see
## The admin's page **[shown]** that it exists, form **[my call]**
*Admin → Playback → Ready films*, in the web and on the phone. Before it is switched on:

```
 Ready films
 Vibe can convert films and episodes before somebody watches them, when the computers have nothing else to do.
 In the last 30 days                         212 films and episodes played, 38 of them converted
   Anna  TV  21:  Severance (9), Slow Horses (7) …     Ben  Phone  12:  Dune: Part Two (4) …     Others  5
 About 14 of these 38 could have been ready in time.                                   [Switch on…]
```

- **Worth it** is said in one sentence. Under 5 converted plays *(start)*: "Ready films would hardly help here. Your
  devices play nearly everything as it is." No plays yet: "Nothing was played in the last 30 days."
- **"Ready in time"** counts an episode only if there was time to make it: the one before was watched more than 3 hours
  *(start)* earlier. Of four episodes in one evening that is the first. Films count only as "by hand".
- Several starts of one title by one person on one day count once, starts under a minute not at all. From this version
  on the device and the reason are noted too: "Living-room TV: picture format, 18 (noted since 4 January)".
- Only admins see it, and no more than Statistics shows them already.

**Switching on** is one window:

```
 Where may ready films lie?
   (•) D:\   Films        1.2 TB free    suggested
   ( ) C:\   Windows      84 GB free     Windows and Vibe need this drive. 50 GB always stay free.
   ( ) Another folder…
   Vibe makes the folder  D:\Vibe ready films
 How much may they take?  [100] GB       about 37 episodes or 14 films                                [More…]
 Who makes them?
   [x] This server                       [from 01:00 to 06:00 v]
       This PC has to be on then. If it goes to sleep, films are made when it is awake again.
   [ ] GARAGE-PC   graphics card         [from 01:00 to 06:00 v]
   [ ] LAPTOP      no graphics card
 [x] The next episode of a series, by itself                                     [Cancel]   [Switch on]
```

- **The system drive is never picked for the admin [my call].** If it is the only one, nothing is picked, and the
  button waits for a choice.
- **When a computer may work** has the same three choices everywhere, and the first is preset for the server and for
  helpers:

  | Choice | Means |
  |---|---|
  | *From 01:00 to 06:00* | Only in these hours, by the server's clock, over midnight too. Within them like the third choice |
  | *When nobody is watching* | No film, episode or Live TV plays anywhere, in whatever way, also on other apps, *Play To* or DLNA. A play that begins ends the work. Music doesn't count |
  | *Whenever it converts for nobody* | Also while others watch. With this the next episodes of a long evening get ready too |

  Under it for the server: "Vibe can't see whether somebody is using this PC. While it works, its fan can be heard."
  Outside fixed hours the server's processor uses half of its cores at most *(start)*.
- **One number.** What always stays free (20 GB, on the system drive 50) is preset, and can be changed under *More*.
- *Another folder…* opens the list of folders that libraries use too. Nobody has to type a path.
- The switch for a computer here and the one on its card (below) are the same one, and both places say so.
- The suggestion is the drive with the most free room, and a limit of 100 GB or half of what is free, whichever is less.
- Refused, with its reason: a folder that can't be written, lies in a library or in Vibe's own folders, or holds
  something else; in Docker one that isn't on a mounted drive; for a Windows service a mapped drive letter, which it
  can't see ("Use the address `\\nas\films` instead").
- A network folder is allowed, with the line: "Each ready film goes over the network twice, when made and when watched."

**Switched on:**

```
 Ready films                                                                       On [====]
 46 of 100 GB in D:\Vibe ready films                                [Stop making]  [Change…]
 Last 30 days: 24 made (65 GB): 17 watched, 4 not at all, 3 watched without it (2 in another language, 1 on
 another device).
 Getting ready
   Severance S2 E5        for Anna, Living-room TV     GARAGE-PC   62 %, about 9 minutes   [Stop]
 Waiting
   Dune: Part Two         for Ben, by hand             tonight from 01:00                   [v] [Remove]
   Slow Horses S4 E3      for Anna, next episode       after that
 Ready
   Severance S2 E4        for Anna, Living-room TV     2.7 GB      goes tomorrow (watched)  [Keep] [Remove]
   Heat (1995)            for Ben, by hand             7.0 GB      German                   [Keep] [Remove]
```

*Keep* holds it until somebody removes it. **Only plays that really ran from the ready version count as watched.** If
less than half of what was made in 30 days was used like that *(start)*, the page says: "More than half of it wasn't
used. Perhaps ready films aren't needed here." Empty: "Nothing yet. Vibe makes the next episode when somebody has
watched one that had to be converted. Or press *Get this ready* on a film."

**Two ways to end it:** *Stop making* ends the work at once; what is ready still plays and goes as usual. The switch
says "This removes 46 GB of ready films. Your own films stay." After that nothing is there, and Play asks nothing more.

## The button **[shown]**, its states **[my call]**
On the page of a film or an episode, in the menu of the web, and under the buttons on phones. On a TV it is the last
button, reached with the arrows.

```
 Web                                          Phone                           TV
 Dune: Part Two (2024)                        Dune: Part Two                  Dune: Part Two   2 h 46
 [ Play ] [ + My List ] [ … ]                 [ Play            ]             [ Play ] [ My List ] [ Get ready ]
            Get this ready…                   [ Get this ready  ]
 Ready for Living-room TV, in German          Getting ready: 62 %             Ready for this TV
```

Pressed, one small window: **for which device** (this person's devices of the last 90 days; the last one that needed a
converted film comes first), and for a series **how much**: *the next episode* or *the next 3*. The window says what
will be made: "In German, with German subtitles in the picture." A TV asks nothing: it means itself and the next
episode. Then: "You'll see it here and at the film when it is ready." There is no message to the phone in the first
version.

| State | What it says |
|---|---|
| Not needed | "Living-room TV plays this film as it is. Nothing has to be made." No button to go on |
| Waiting | "Will be made ready tonight, for Living-room TV." [Don't] |
| Getting ready | "Getting ready: 62 %, about 20 minutes." Playing it now works |
| Ready | "Ready for Living-room TV, in German, until you have watched it." |
| No room | "There is no room for it just now. It is made when other films have gone." Admins also read: [Ready films] |
| Can't be made | One sentence from the table of troubles |
| Switched off | No button. Admins find the page by its name |

**Who may press [my call]:** everybody who may have films converted, for what they may see, up to 10 waiting titles each
*(start)*. A switch on the page keeps the button for admins.

## The helper's own switch **[shown]** that they are two, form **[my call]**
*Admin → Transcoding → Other computers*, in each computer's card, and the same card for this server:

```
 GARAGE-PC                                                     Ready
 Helps viewers       [Automatically v]
 Gets films ready    [On ====]   [from 01:00 to 06:00 v]
                     (•) Only while it is on anyway
                     ( ) Stay awake in these hours until the list is done
```

The server's own card has no choice about staying awake: Vibe never keeps the server awake for this.

*Helps viewers* is today's *Use it* and isn't changed by this. *Never* there and *On* here is a PC for the nights only.
A newly approved PC begins with *Gets films ready* off. On the PC itself, Vibe Worker's page shows the same switch to
read, and while it works: "Getting a film ready. It stops when you use this PC." *Pause* there stops it too.

## Every sentence of trouble **[my call]**
| What | What people read |
|---|---|
| The limit is reached | "All 100 GB are used. 3 titles wait until something has been watched." [Change…] |
| One title is larger than all the room | "This film needs 12 GB, more than all the room for ready films (10 GB)." [Change…] |
| Too little free on the drive | "Only 18 GB are free on D:. Vibe keeps 20 GB free, so nothing is made." |
| Ready films had to go for that | "D: was nearly full, so 3 ready films were removed." |
| The system can't say how much is free | "Vibe can't see how much room D: has, so it makes nothing there." |
| The folder is away | "D:\Vibe ready films can't be reached. Films are converted as usual until it is back." |
| No computer may work | "No computer is allowed to get films ready." [Choose] |
| Nobody was free in the hours | "GARAGE-PC wasn't on last night. 4 titles wait." Shown after two nights |
| The server was asleep or off | "This PC wasn't on last night between 01:00 and 06:00. 4 titles wait. Choose other hours, or change when Windows goes to sleep." [Help] Shown after two nights |
| The film's disk is asleep | "The disk is asleep. Vibe makes it from 02:00 on." |
| A better version has come | "Made again, because a better version has come." |
| Helper too old | "Vibe Worker on GARAGE-PC has to be updated for this." [Update] |
| The file is still arriving | "This file isn't complete yet. Vibe waits for it." |
| A better version is on its way | "Radarr is just fetching a better version. Vibe waits for that one." |
| Can't be converted | "This film could not be converted: {reason}. Vibe doesn't try it again until its file changes." [Try again] |
| Too slow | "At this speed it would take 31 hours. It was left out. A PC with a graphics card could do it." |
| The original is gone | Nothing in the list. In Activity: "Ready film removed: Heat (its file is gone)" |

# How it chooses what to make
## Wishes **[shown]** next episode and button, rest **[my call]**
- **The next episode.** When somebody has watched at least 5 minutes *(start)* of an episode that wasn't played as it
  is, Vibe takes the next one that this person may see and asks the question of call 1 for the same device. If the
  answer is "its picture would be converted", it is wished. A ready episode counts the same, so the chain goes on.
- **One ahead** for each person and series. If there is no next one yet, Vibe asks again when a new episode of that
  series arrives. Who watches four episodes in one evening finds the first ready. The others are converted as today,
  unless a computer may work "whenever it converts for nobody".
- **By hand**, for a film, an episode or the next 3.

All sources fill one list; "recently added" could later be one more. Each wish says for whom, for which device, why and
since when. Several wishes for the same version are one piece of work with several names. **The order:** by hand first,
then the next episodes of whoever watched last. A wish goes when its title has been watched, when nobody wants it any
more, or when it is 30 days old *(start)*.

## For whom and in which form **[my call]**
Vibe keeps the last request for Play of each device of each person. With it today's decision is asked for another title,
and the answer is the form.

**What counts as a device:** the person together with the number that the app gives itself (`device_id`), with name and
platform beside it. Never the row in the table `devices`: that one is new after each sign-in and each change of profile.
So two people who share a TV each keep their request and their wishes. They go when the person is deleted, when somebody
removes the device on the page of devices, or after 90 days without a play. The button's list comes from here too.

**What is kept of a request:**

| Kept | Not kept |
|---|---|
| What the device can play, sound that it takes as it is, comforts for the sound, forms of subtitles, a header with each part or one, whether the player seeks by itself (`fullTimeline`) | File, track numbers, place in the film: they belong to one title |
| *Auto* or a picked quality, the measured speed, a drawn-in subtitle (language and kind), at home or away: each **for the last two plays** | The player's second try after an error (`forceTranscode`, `noDirectPlay`), and what a slow line changed in mid-film |
| | Requests for trailers, music and Live TV |

**What lasts counts, what belongs to one evening doesn't.** What the device can play and the limit of the person always
count. A picked quality, a measured speed, being away and a drawn-in subtitle count only if the last two plays on that
device both had it, and of two speeds or qualities the larger one. So one train ride or one bad Wi-Fi evening makes no
small film, and who always watches from away gets one.

| | What is made |
|---|---|
| Picture | H.264, 8 bit, ordinary colours. **The size comes first:** what this device would get by today's decision, at most 1080 lines. It is part of the form and doesn't change with the next row |
| Bitrate | Picture and sound together 5 % *(start)* below the smallest of: the preset (8 Mbit/s), the limits of device, person and way from outside, and the source as today. So 7.6 at the preset, 3.8 for somebody with 4. A player's limit counts both, so a film exactly at the limit would be converted again |
| Devices that may get more (Jellyfin apps, "20 Mbit/s" on the web) | The preset all the same: Full HD at 8 Mbit/s is enough here too, and a film stays at 7 GB instead of up to 27. Who picked 4K by hand at the last two plays gets nothing made, as it wouldn't fit |
| Sound | The track this person would get, as this device would get it. Dolby or DTS that the device takes stays as it is, and comes on top if no limit speaks against it. Never fewer channels |
| Subtitles | Not in the picture. One is drawn in if this person had one drawn in at the last play of the same series, or at the last two plays on that device, and the title has one in that language. Play in Vibe's own apps never draws one in by settings alone, so this habit is what there is to go by |
| Parts | As today: `MPEG-TS` with AAC, `fMP4` with one header when the sound needs it |
| HEVC | Not at first. It saves a third of the space, but fits fewer devices and has header trouble between encoders |

Today the lines follow from the bitrate alone. Tried with the real function: 5 % less and the sound taken off turn 720
lines into 540 at a limit of 3 Mbit/s, and 1080 into 720 at 6. Such a version would never fit. So a conversion has to be
told its size. Today it can only be told a largest one.

That makes about 2.7 GB for an episode of 45 minutes and 7 GB for a film of two hours (shown to the owner: 2.8 and 7.5,
with the sound on top of 8 Mbit/s). If a version that exists or waits also serves the new wish by the table under "Does
it fit?", no second one is made. No request is kept yet (a new device): H.264, Full HD, AAC.

**Which file it is made from:** the one that Play would convert. That can be a lighter copy of the same film for Vibe's
own apps, and is always the main file for Roku and Jellyfin apps.

# Where it is made, and how it gives way
## Who makes it **[my call]**, that the admin decides **[shown]**
Among the computers that are allowed, in their hours, switched on, and that convert nothing else; a helper also only
when it isn't paused, not on battery, not in use and not in a full-screen program. A card comes before a processor, then
a helper before the server, then the faster. One film for each, at most two at once in the house *(start)*. Of the
server's own PC, and of a computer paired by command, Vibe can't tell whether somebody uses it: these go by their hours.

- **Only the switches of this page count**, in Basic and in Advanced mode. All devices of an allowed computer that have
  passed their test and aren't set aside can do it. An entry that is switched off in Advanced mode stays out. Wherever
  Vibe asks today whether a computer may help, it asks for this kind of work: at the choice, when a film goes on
  elsewhere, and when a line is tested. So a PC with *Helps viewers: Never* and *Gets films ready: On* gets its figure
  too.
- **Playing speed doesn't matter**, which is what makes weak PCs useful. **Too slow** is more than 12 hours *(start)*
  for one title: then it waits for a better computer, and the page says so.
- **Any computer may go on with another's work** in `MPEG-TS`, as films do today. An unfinished **`fMP4`** title stays
  with its computer. Only when that one has been away for 3 nights *(start)* or has failed, another begins it anew. The
  old parts go when the new ones have come as far, and until then the room for both is counted. Without this two
  computers could throw away each other's work night after night.
- **How:** an ordinary conversion whose folder is the larder, and an inner reader that asks for part after part. The
  converter runs at the lowest priority on the server, and as today at a helper. It doesn't take part in "make room".
- **Keeping awake:** a PC is only kept awake for this if the admin chose that, and only in its hours. The helper has to
  hear that a run is none for a viewer. Vibe Worker 1.0.69 doesn't understand it and would stay awake, so such a PC gets
  this work only with *Stay awake*, else after its update.

## Whoever is watching comes first **[shown]**, how **[my call]**
1. **Before a computer is chosen** for a Play that needs converting, for a skip or for a film that changes computers,
   all making ready is ended, everywhere. It is then not in the count: neither as a place, nor as load, nor on the line,
   nor below the server's limit. Nobody waits for the end. *Play To*, DLNA, Live TV, recordings and converted downloads
   don't choose a computer, so the sign is one common place where every conversion for a person reports its start. Music
   and muted previews cost next to nothing, and the work goes on beside them.
2. What was being written is thrown away, at most one part for each computer. All finished parts stay.
3. **It goes on** 60 s *(start)* after the last such start, only on computers that convert for nobody.
4. It also waits for: recordings with a converter, converted downloads, speed tests and tests of cards, which otherwise
   would never find a quiet computer, an update of the server or a helper, and another heavy task of Vibe on the server.
   None of these ever waits for it.
5. Somebody uses the helper, it goes on battery or is paused: the work ends there at once, whatever else is chosen.
6. **The two parts made just before Play** are also made when somebody only rests on a picture or opens a page. Before
   that Vibe asks whether a ready version fits. If so, nothing is made and no work ends. If not, the work ends only at
   the computer that is to make the two parts, and goes on after 10 s *(start)*. So an evening of browsing doesn't stop
   everything.

**How fast it may go.** Without a viewer a film runs through as fast as the computer can (9 times playing speed in the
trial), and would take all that the line and the disk give. So:

- **To a helper** the server sends the film at two thirds *(start)* of the measured line at most, less everything that
  is being watched at that moment. It reckons that anew whenever a play starts or ends, also one that plays as it is.
- **While anybody watches,** the work reads its film at twice playing speed at most *(start)*, on the server too, so
  that the disk has enough left for a film that plays as it is. FFmpeg has an option for that; tried, it keeps to it. It
  can't be changed in mid-run, so the server's own run begins anew at the first missing part.
- **If less than playing speed is left, or the line was never measured,** the work at that helper ends until nobody
  watches.
- The helper's command and its strict check stay as they are, because the server alone slows down what it sends.

**What it costs on the line**, by the server's own assumptions: 18 GB for a Full HD film and 54 for one in 4K to the
helper, 7 GB back. **What it costs in time**, worked out from speeds measured with 4 cores and no card: an episode in
Full HD about 16 minutes, a film about 42, in 4K HDR nearly 2 hours. So a night of 8 hours makes some 30 episodes or 4
films in 4K HDR. Cards have never been measured in this project.

## When a file may be begun **[my call]**
- It is whole, by the function of the apps design (1.2), and its size and time haven't changed for 30 minutes *(start)*.
- No better version is on its way: nothing for that title in the queue of Sonarr or Radarr, nor in *On its way*. This is
  asked before the start and every minute after. If one shows up, the work ends, so that on Windows the app can replace
  the file, and begins with the new one.
- **Sleeping disks.** The hours that were chosen for a computer are also the permission to wake a disk, once for each
  wanted title. Without fixed hours the work begins while the disk is still awake after watching, else in the
  maintenance hours (02:00 to 05:00 unless changed), also when the disk-friendly mode is off. If that mode is on, disks
  are woken only in its hours. The same holds for the disk with the folder. Only Linux tells Vibe whether a disk sleeps;
  elsewhere Vibe just begins.
- On Windows a file is in use while it is being made ready, so nobody can rename or replace it by hand. Help says so,
  and *Stop* on the page frees it.
- Not: files of providers and sources from plug-ins, files marked as damaged, titles whose file is missing.

# Keeping, limits, tidying up
**The folder** holds a small file that says whose it is, and a folder with a made-up name for each version: its parts,
its header, and a small file with the facts from the table. No titles in names. It isn't Vibe's temporary folder, which
is emptied at each start of the server, and it isn't in the backups: what is lost there can be made again.

**Room [shown] the limit, details [my call].** Before a title is begun its whole size is reserved. It is begun only if
what is there, what is reserved and this title stay below the limit, and the drive keeps its minimum. While it is made,
the drive is asked every 30 s, and below the minimum the work ends. The sizes stand in the table, so nobody counts
files.

**When room is needed for a wish,** films go in this order: watched ones at once, without waiting for their day; then
those that nobody has played for 14 days *(start)*, the oldest first, by hand or not. If that isn't enough, the wish
waits.

**When the drive falls below its minimum for another reason** (downloads, recordings, a growing library), ready films
give way until it is kept again: watched ones first, then the next episodes that nobody has played for the longest time,
then those by hand. Vibe looks every few minutes *(start)*, also when nothing is being made, and the page says what had
to go. Without this a home would be worse off than with no ready films at all.

Never for either reason: a film that is playing, and one with *Keep*.

| Title | Goes |
|---|---|
| Watched by everybody who wished it | A day after **[shown]**, sooner if room is needed |
| The original changed, was replaced or is gone from the library | At once. After a replacement the wish stays, and the film is made again, by itself at most once in 7 days *(start)* |
| Not watched to the end, by itself or by hand | 30 days *(start)* after it was made or last played |
| Parts of a title that nobody wishes any more, or that was set aside | At once |
| *Keep* | Only by hand |
| Somebody is playing it | When they have closed it |

- **Only the date of the original is another one, the size is the same:** some programs set a file's date later, and on
  some USB drives it moves by an hour when the clocks change. Play converts at first. In the background Vibe compares
  the length and a sample from the beginning, the middle and the end with what it noted. If they are the same, it notes
  the new date, and the version stays.
- "Watched" is Vibe's own mark, by whatever app or by hand. A mark that is taken back within the day keeps the film.
- **The original is never touched [shown].** The larder only ever deletes in folders that it made itself, below its own
  folder, with its own file in them.
- On Windows a file in use can't be deleted: it is marked as leaving, offered to nobody, and tried again.
- The title's file is missing for a while (apps design 1.3): the ready film stays and waits with it. It isn't offered
  either, as the title can't be played then.
- Another folder is chosen: Vibe begins anew there and removes what is in the old one. If that can't be reached, the
  page says where the GB still lie.

# At Play **[my call]**
## Does it fit?
Vibe decides as today. If the original plays as it is, or is only repackaged, that happens, whatever is ready. If its
picture would be converted, Vibe looks for a version of **this file**, and takes it if all of this is so:

| Point | Fits when |
|---|---|
| Source | The file's size and date are those it was made from. They are looked at anew at each Play |
| Sound | The same track, a kind that the device takes, no fewer channels, and Atmos or DTS:X if it would have got that |
| Subtitle in the picture | The same one, or none in both |
| Picture | The device takes it, and it is as large as what the device would get, or 1080 lines. After a 4K quality picked by hand only the former counts |
| Size | The whole stream is within the limits of the device, the person and the way from outside, and within the measured speed |

Of several, the largest picture wins. Otherwise Vibe converts as today, and the dashboard says why: "A ready version
exists, but in German."

**A title with several files.** Apps that can change files (they send `tracksFrom`) get ready versions of every equal
file, by the rules of the file choice (`fileChoice.ts`), sound and subtitle included. An equal file that plays as it is
still comes first, then a ready version, then converting the lighter copy. All other apps get only versions of the file
they would be given. Wishes of several devices are joined by the same rule.

## Play never looks through the folder
Whether a film is whole, or how far it goes, stands in the table: parts are made one after the other, and the table
counts them. At Play Vibe asks for the folder and the first part once, without holding up the server, for at most 1
second *(start)*. No answer: Vibe converts as today and leaves the folder alone for a while, as it does today with the
disks of films that don't answer. The same limit holds for each part while the film plays, and while one question is
open no second one is put to that folder. Listing, comparing and deleting run in the background, never while the server
starts.

## What happens then
- **Ready from the viewer's place to the end:** no computer is asked, no limit counts, nothing is refused. The limit on
  streams for each person stays. The film has the part length it was made with, also when that setting was changed
  since. It never had a place at a computer, so it keeps none for the next start of that device either.
- **Only the beginning is ready** (somebody was quicker): that plays, and the rest is converted. A computer is chosen as
  today, and can be refused as today. What it makes lies in the temporary folder and isn't kept: later the larder makes
  its own rest.
  - **A slow computer works on without a break** while the viewer is still in the ready part: the rule of 3 minutes
    ahead doesn't hold for one that was slower than 1.5 times playing speed with such a film, or whose speed isn't
    known. So half an hour that is ready really is a head start of half an hour. A quick one starts as today, 80 s
    before the ready part ends, and isn't busy for nothing. Its temporary folder needs the room for that, and if there
    is none, today's rule holds.
  - **With one header for the whole film** (`fMP4`; only the web player takes a header with each part) the beginning is
    used only if the same maker can go on with it now. Otherwise Vibe converts from the viewer's place as today, so that
    nobody gets a new start in the middle.
- **In *Auto*** players get up to four sizes today and change between them without a break. A ready film has one. An app
  that can start a film again by itself (web, its TV apps, phones) gets that one, and if the line gets too slow it
  starts again smaller, converted, with a short interruption. The Roku app can't do that. For it the list of sizes
  stays: the ready film stands first, in place of its own size and the larger ones, and the smaller ones are only
  converted when the player goes down. Until a real Roku has shown that this works, Roku converts as today.
- **Skips** go anywhere at once. **A missing, empty or unreadable part** is made while the film plays, and the version
  is completed later. **If the folder goes away in the middle,** the film goes on by converting in the same way.
- **Another language, another quality, a drawn-in subtitle:** the player starts again at the same place, as today, and
  the question above is asked anew. Going back to the first language finds the ready film again.
- **The dashboard** says "Ready film, made by GARAGE-PC on 2 January" instead of a converter. In the history it stays
  "converted", with a note that it was ready.
- **Watched share:** each part that has gone out whole from a ready version counts once. If the title was watched
  without it, the table keeps why: another language, another device, a changed file. That gives the line on the page.

## When something breaks off
| What | Then |
|---|---|
| Restart or update of Vibe | The work goes on at the first missing part. An automatic update doesn't wait for it |
| Power cut | Of a title in the making, the last 3 parts *(start)* of each computer are made again, as they may be torn. Number and size of the parts of ready titles are compared with the table once |
| The drive is full although Vibe kept its distance | The cut-off part goes, the work waits. Films that are playing aren't touched |
| The folder is empty, or an older one is back | Table and folder are compared soon after the start, in the background. What is only in the table goes from it. What is only in the folder is deleted if it carries this server's own mark, and left alone otherwise |
| A backup is restored, perhaps on another PC | The same. If the folder can't be reached there, ready films are off until one is chosen |
| The converter fails | Once more on another computer, once more a night later, then it is set aside with its reason |

## What it leaves to the apps design
Helpers in another place (its part 4) never get this work: a computer `from: 'away'` isn't among those asked. Their
"yes" is for films of viewers, within the home's upload. Should somebody want it later, it needs a yes of its own.

# Old and new together **[my call]**
- **Back to an older version:** it ignores the table, the folder and the notes, and converts as ever. The folder keeps
  its GB. Forward again, Vibe compares and goes on. The release notes say so.
- **Older phone and TV apps, Jellyfin apps:** ready films play there. Only the button is missing. Roku: see "In *Auto*".
- **Vibe Worker 1.0.69 and workers by command:** make the same parts with the same commands; the strict check of
  commands stays as it is. What they lack is under "Keeping awake". A newer one at an older server is never asked for
  this.

# What goes into the database **[my call]**
| Where | What |
|---|---|
| `larder` (new) | One line for each version: `id`, `item_id`, `media_id`, size and date of the source, the form (sound track, channels, kind of sound, drawn-in subtitle, lines, whole kbit/s, kind of parts, part length, real length, HDR conversion), `state` (wanted, making, ready, leaving, aside, gone), the wishes (who, the app's `device_id`, its name and platform, why, since), `keep`, parts made and planned, bytes, reserved, folder, who made it, the header's bytes, a sample of the source, tries and trouble, times played, share watched, watched without it and why, made, last played, gone and why |
| `play_history.how` (new column) | For each play: the device, why it was converted, and whether a ready version was used. Empty for older plays |
| Settings store (`kv`) | The switch, folder, limit, minimum, sources, who may press, the choices for each computer; and for each person and device what is kept of the last request. Apart from the settings, which an older version saves as a whole |

Lines that are gone stay for 90 days, for the figures on the page. The table hangs on no other one: if a title is
deleted, its line has to stay until its folder is gone. When wishes and requests go is under "What counts as a device".

# Texts and help **[my call]**
- All texts in the five languages (en, es, fr, it, ro), with real plural forms: server, web, phone, TV, Vibe Worker. The
  same words everywhere: "ready", "getting ready", "makes". Not: cache, pre-transcode, optimise, job, segment.
- New help: *Ready films* (is it worth it here, switching on, the button, where the GB go, why a film is converted all
  the same, a second version by Radarr instead). Changed: *Transcoding*, *Buffering*, *Let other computers help*,
  *Storage*, *What's new*.
- `CODEMAP.md`, `API.md`, `PERFORMANCE.md`, `PLAYBACK.md`, and decisions for: making ready isn't a viewer, when a
  version fits, the exception from "no conversion runs to the end", what is left out.

# How it is proven and measured **[my call]**
**Here, on Linux, in the normal tests**
- The trial above as lasting tests, with `fMP4`, *Auto* and the server at its limit; the temporary folder stays empty.
- **Giving way** with the houses of the worker design, each once with a film in the making on every computer: each
  viewer gets the same computer, size and speed as without it. Also for a skip, a film that moves, a prepared film and
  Live TV.
- "Does it fit?" as a table of cases for each row and app. **What is made for a request must fit the same request:** for
  every quality that the web offers, and limits of 1.5, 3, 6 and 10 Mbit/s, with and without *Auto*. Also: a Jellyfin
  app with a film that is only repackaged elsewhere, one evening on a slow line, a start after an error, a title with
  two equal files.
- **Two people on one TV,** who change profiles, sign out and in again: both keep their requests and wishes.
- **A folder that answers slowly:** 1,800 parts with 20 ms for each answer, and one that never answers, at Play and in
  mid-film, while a second viewer plays on without noticing.
- **A half-ready film** with a slow converter, and in `fMP4` with another maker.
- **A 4K film that plays as it is** beside work on the same disk and the same line, and a helper without a figure.
- **A place that never was:** limit 1, somebody else converts, a ready episode ends, the next isn't ready. It is asked
  about like any other start.
- A source that changes before, during and after; same size with another date, with the same and with other contents; a
  better version announced in mid-work.
- Room: limit, minimum, unknown, full in the middle, two titles that would fit only singly, a title larger than the
  limit, and a drive that downloads fill from outside. Nothing outside the larder is ever deleted: a foreign file in it,
  a link, a folder that isn't ours.
- Killed at every step and started again. An older version with the new database, and back. The list with 500 wishes.
- Switched off: not one further query at Play. Every sentence in five languages, on a phone's width and by remote
  control.

**On GitHub's Windows machine:** ending and deleting within a second of each other, a part in use, a folder on a drive
letter and on a share, 20 films of 1,800 parts: listing, deleting, and with the virus scanner on. If small files turn
out slow there, several parts go into one file with a table of places.

**Measured** and written to `PERFORMANCE.md`: time to the first picture and for a skip, ready and not; processor time
while watching; time and GB for each kind of film; time from Play until a computer is free again. Aimed at *(start)*:
free in 100 ms here and 500 ms at a helper.

**What only a real home can show:** a card that works for hours, one TV of each kind, a Roku on weak Wi-Fi, an iPhone
and a Jellyfin app with a ready film of full length, a family PC that sleeps when it should, and whether the share that
was watched stays above half. A pre-release first, with a short list of things to look at.

# Steps **[my call]**
S, M and L compare the steps with each other. Each ends with working tests and can be merged by itself.

| Step | What | Size | Needs | Release |
|---|---|---|---|---|
| **1** | The page with the last 30 days; each play notes device and reason; what is kept of the last requests | S | – | 1 |
| **2** | The table; one function for the whole start, shared by Play and the wish list; "Does it fit?"; Play from the larder without looking through it; no computer, no limit, one size, `fMP4` too, dashboard | L | 1 | 2 |
| **3** | The folder: choosing, limit, minimum, giving way, comparing, tidying up | M | 2 | 2 |
| **4** | Making on this server: wish list, a fixed size, inner reader, giving way, pace, sleeping disks, going on after a break, whole files | L | 2, 3 | 2 |
| **5** | The page switched on, the button on web and phone, troubles, help | M | 4 | 2 |
| **6** | The next episode by itself | S | 5 | 3 |
| **7** | Helpers: two switches, hours, keeping awake, the line and its limit, Vibe Worker's page | M | 4 | 3 |
| **8** | The button on TVs, Roku after its trial, what the real homes showed | S | 5 | 3 |

**What the page shows in each release:**

| Release | The page |
|---|---|
| 1 | Only the figures and the sentence whether it is worth it, with the line "Ready films come with a later version." No button |
| 2 | *Switch on*, with folder, GB and this server, without helpers and without "the next episode". The button *Get this ready* |
| 3 | As in the sketches |

Release 1 changes nothing about playing and can go out with the repairs of the apps design. Step 4 uses that design's
function for whole files (1b), which is planned to come first; without it, 30 minutes without a change and a file that
can be read to its end stand in. The owner has decided for this way, so all steps are planned. The figures of release 1
decide in each home whether it is switched on.

**Left out on purpose [my call],** because it can all be made again or added later: a whole season at once, more than
one episode ahead by itself, moving the store to another folder, taking over films found in a folder, a word before a
film goes, a message when a film is ready.

# Left to the builder
- How work without a viewer is marked where places and load are counted. What is only prepared has such a mark already,
  and that is a good model.
- How the parts of a conversion are looked for in two folders, of which one is only read. The one that is read must
  never be deleted from, also when a part is empty.
- How a conversion is told a fixed size, and how the server slows down what it sends to one helper.
- Under which names a header is kept, so that the first request finds it without a run.
- How "too slow" is told before a start, for helpers without figures. All *(start)* values, after measuring.
- Names in code, the form of the table, icons, the order of sentences, and the phone's layout, within the sketches.
