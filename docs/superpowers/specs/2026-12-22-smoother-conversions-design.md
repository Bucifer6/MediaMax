# Smoother conversions on the server: design

**Out in 1.0.57: parts 1 and 2, and pausing on Windows from part 3. Out in 1.0.58: making room (part 3) and keeping up (part 4).**

Date: 2026-12-22 · Status: approved · Step 1 of 4 (server fixes, Vibe Worker app, apps and workers
elsewhere, copies prepared ahead)

## In short

When a device can't play a file as it is, Vibe converts it while you watch. This release makes that start faster, freeze
less and cost the server less work, on the owner's Windows server first of all. Four changes:

1. **Choose the right file.** If a title has a copy that plays without conversion, play that one.
2. **No freeze after skipping about.** Vibe keeps track of which parts are already converted and carries on after them.
3. **Pause on Windows, and make room.** The converter rests when it is well ahead, and gives way while someone else is
   waiting for a film to start.
4. **Keep up.** When the server converts more slowly than the film plays, Vibe first uses a faster setting, then a
   smaller picture.

No new settings and no database change, so going back to 1.0.56 stays possible. The phone and TV apps already installed
keep working. They need a small update only for the first change.

## Why

The owner asked for conversions that are "smooth and fast" with "light hardware usage". What was measured on 2026-12-22,
on a 4-core Linux test machine without a graphics card (use the numbers for comparison, not as the owner's own):

| Today | Measured |
|---|---|
| A film starts while three others, each 20 s ahead of its viewer, convert at full speed | 8.5 s to the first part; 1.9 s when it is alone |
| The same with those three paused | 1.9 s with signals, 2.6 s with the pause keys |
| Skip ahead, go back, then skip forward to where the converted part ends | stuck for 67, 74 and 82 s in a test script; a real player gives up sooner |
| Three viewers at once on the CPU | most streams stop several times in 45 s |

And found in the code: on a Windows server nothing is ever paused, so every conversion runs at full speed to the end of
the film (`transcoder.ts` `throttle()`); and the widest file is always opened, so a 4K HDR file is converted even when a
1080p copy beside it would play as it is (`playback.ts` `planPlayback()`).

## Goals

- A start or a skip is not slowed much by other people's films, once those are 16 s or more ahead of their viewers.
- No wait much over 5 s after skipping back and forth when nobody else is converting, for films this server converts at
  least three times as fast as they play, and no internal error for a part Vibe can still make. 4K HDR on the CPU alone
  takes longer.
- No picture conversion when an equal copy of the title plays without one.
- A server without a graphics card that is a little too slow plays without stopping again and again. A faster setting
  helps every player during the film. Where that isn't enough, Chromium browsers get a smaller picture during the film
  and everyone else from their next film on.
- The admin can see why a film was changed (another copy, a faster setting, a smaller picture).

## Non-goals

- The Vibe Worker app, its installer, discovery, balancing and reconnecting (step 2). Workers get the fixes here only
  where they share the code.
- Relaying Sonarr, Radarr and the rest (step 3). Copies prepared ahead, or keeping converted parts for the next viewer
  (step 4).
- Live TV, converted downloads and Play To. They keep working as today.
- Shorter segments or a different default speed setting for everyone.
- Deleting parts that were already watched. Docker's small memory disk can fill during a long conversion (about 65
  minutes for 4 GB at 8 Mbps, calculated). This release only says so clearly when it happens; the fix goes on the
  backlog.
- A better file choice for Jellyfin apps, downloads, DLNA browsing and Play To. They open the same file as today.
- A version picker on the web or Roku.

## Anti-goals: these would mean failure, even if it technically works

- **The wrong film plays.** An extended cut, a 3D copy, disc 2 or a copy without the viewer's language is never swapped
  in.
- **A viewer who picked a version, quality or track doesn't get it** when the server can deliver it.
- **The picture or sound gets worse for someone whose film was playing fine**, or the picture swings up and down.
- **A converter is left running** (or paused, holding memory and the graphics card) after the viewer has gone or Vibe
  has stopped.
- **Something that works on Windows today gets worse** beyond what is named under "The trade on Windows" (part 3).

## Constraints

- The owner's server is Windows. Everything was tried on Linux so far, so the Windows check below comes first.
- The converter Vibe ships has pause keys: `p` and `u` on its standard input. Tried with the shipped Linux build: `p`
  stopped it and `u` resumed it, and it could be ended while paused. The shipped `ffmpeg.exe` contains the same keys,
  not yet run.
- Workers accept only commands from a fixed list (`workers/protocol.ts`). Old and new versions must work together.
- `docs/decisions.md` 2026-12-01: a lost worker hands the film to the next entry; Basic mode uses one method. Unchanged.
- `docs/lessons.md` L11: a pass on Linux proves nothing about Windows.

## Approaches

For the whole project the owner chose between three on 2026-12-22:

1. **Share the work live** *(chosen)*: fix the server, then let workers take whole films. Helps every film, including
   new ones; films are still converted at play time.
2. **Prepare copies ahead**: plays at once, but needs about 7 GB per two-hour film and misses anything new. Can follow
   as step 4 with the same workers.
3. **Shared folders**: workers open the film folders themselves. Less traffic, but every computer needs the same
   folders.

Within this release, the main choice was how to pause on Windows: keys sent to the converter (chosen: works with what
Vibe ships), freezing the process through Windows itself (needs native code), or slowing the converter down with a fixed
speed limit (tried: no help beside three films, about 0.8 s faster beside one, and it also slows the film itself after a
skip).

## Part 1: choose the right file

The **main file** is the one Vibe opens today (the widest).

1. If the main file plays without converting its picture, play it. Nothing changes, so a 4K HDR TV still gets 4K HDR.
2. Otherwise look at up to four other files of the same title that are **interchangeable** with it. All must hold:
   - a local file that was read successfully;
   - the same edition;
   - the same marks in the file name: extended, unrated, uncut, theatrical, director's or final cut, ultimate, special
     edition, remastered, IMAX, open matte, fan edit, 3D (3d, sbs, hsbs, ou, hou, mvc), and disc or part numbers. Also
     every version that runs as long as the film, so that its length doesn't give it away: uncensored, censored, rough or
     assembly cut, alternate cut, ending or version, workprint, reconstructed, despecialized, black and white, black and
     chrome, noir, *Justice Is Gray*, colorized, sing-along, RiffTrax, commentary, burned-in subtitles (korsub, hardsub,
     hardcoded, hc) and cinema recordings (cam, hdcam, camrip, telesync, telecine, hdts, hdtc). Never a bare "ts": the
     name is read with its extension. A dub needs no mark, because its sound track has another language;
   - both lengths known and no more than 2 s apart, because the resume position, chapters, intro markers and watch
     parties use one position for every copy of a title.
3. A file qualifies if it plays without converting its picture, keeps the audio language Vibe would have chosen and the
   subtitle the viewer's rules would have chosen, and is no smaller than the picture the conversion would have given. A
   1080p copy is enough too, unless the viewer picked a 4K quality by hand (more than 20 Mbps). So a 720p copy does not
   replace a 1080p conversion, and in *Auto* on a sharper screen a ready 1080p copy wins over converting the 4K file.
   **Sound counts too:** this device must not get fewer channels than it would have got from the main file, nor lose
   Atmos it would have got. A stereo copy is fine for a browser on stereo speakers, not for a TV with a surround system.
4. Of those that qualify take, in order: the larger size class, HDR the device can show, direct play before repackaging,
   the higher bitrate, today's order.
5. If none qualifies, the main file is larger than 1080p and the conversion would send 1080p or less in SDR, convert the
   best interchangeable copy that is at least that size and keeps the languages and the sound, as in rule 3. Converting
   the 1080p copy cost about a quarter of the CPU work of the 4K HDR file (1.3 against 5.7 CPU-seconds per second of
   film).
6. Otherwise, use the main file as today.

**Which file the app means.** Track numbers mean nothing without their file. Today that is hidden, because every app
gets the same file unless the viewer picks a version. So a start request gains one optional field: the file its track
numbers were read from. The field also tells the server that this app can handle a file other than the main one. An app
that doesn't send it gets exactly what it gets today. With it the app also says which subtitle is on or was picked on
the title page, or that subtitles are off; if it says nothing, the viewer's rules apply. This is only information,
separate from today's subtitle number, which stays reserved for burning in.

- **Starting** means Play, resume, the next episode, casting to another device or coming back from it, or picking a
  quality in the player's menu. The app names no version, and the server chooses with rules 1 to 6. An app that sends no
  track numbers and doesn't know the title's files yet (the next episode, Continue watching, preparing an episode from a
  list) sends the field with the value "none". Without track numbers, "none" and a file's name are the same request, so
  a prepared start still matches Play. So picking 4K by hand while the 1080p copy plays brings the 4K file, and picking
  1080p while the 4K file plays brings the 1080p copy.
- **Carrying on** means a skip, another sound track or subtitle, a retry, a reconnect after a long pause, or a step that
  Auto takes by itself. The app names the playing file, and a named file always wins. A version the viewer picked also
  stays when they change the quality.
- If the server chooses another file than the one the numbers came from, it finds the sound and subtitle of the same
  language and kind there (normal, forced, commentary, for the hard of hearing). A copy without a match doesn't qualify.
  The same holds the other way round: if the numbers came from a copy and the main file has no match, the server stays
  with that copy, converted if needed, and Auto doesn't go back up to the main file. Only where the main file is used in
  any case (a copy that failed, Play To) do the viewer's language settings choose instead.
- The answer says which file, sound track and subtitle were chosen, and the app uses those numbers from then on. The web
  app then no longer has to choose a sound track itself, which today would tie some viewers to the main file.
- A copy has failed when it stops with an error before its first picture, or when the player says it can't decode it. A
  film that was already playing and loses its connection first reconnects to the same file, a limited number of times.
  If the named file no longer exists, the server chooses as at a start. If a chosen copy has failed, the app goes on at
  the same position with the main file, converted if needed, for the rest of that film. If the main file itself fails,
  the app asks for a conversion of it. Today the web player only sets a 20 Mbps limit, so it can ask for the same
  smaller file again without end.
- If only the measured speed ruled out the main file, and not a set limit, the web app goes back to it when the
  connection recovers, as it does today from a conversion.
- Prepared starts and Play send the same fields, so they choose the same file.
- Play To still opens the main file. The web player sends the same field with it, so the numbers are matched there too.

**Room for a repackaged copy.** Repackaging writes the whole film to the segment folder. Choose such a copy only if the
folder has space for the rest of the file (Docker's default is a 4 to 8 GB memory disk). Otherwise keep today's choice.

**What follows the played file:** subtitle search, download and delete, AI subtitles, subtitle OCR, "what song is this",
scrub pictures and the facts in the player's statistics. Resume position, chapters and intro markers stay per title.

**Who gets this, and when:**

- Web browsers and the Samsung, LG and Hisense TV apps: with the server update, because the server sends them the web
  app.
- The phone, Android TV and Fire TV apps: with an app update released together with the server. Until it is installed
  they play the same file as today.
- Roku: with the next version of its channel.

**What people see.** The player's statistics and the dashboard say, for example, "Playing the 1080p version: the 4K file
would need converting". If a copy was not used, the dashboard says why, for example "1080p copy not used: 14 s shorter".
There is no pop-up.

## Part 2: no freeze after skipping about

Vibe cuts a film into 4-second parts (segments). The freeze comes from counting old parts as new work: the converter
pauses in the wrong place, then converts the old parts again while the viewer waits.

1. **The disk says what exists. Each run knows where it must stop:** the first finished part at or after its start. A
   run never converts a finished part again and never counts it as its own lead.
2. **Lead** means finished parts without a gap, counted from the part the player last asked for. This one definition is
   used everywhere in this design.
3. When a run reaches a finished stretch it ends. The next run starts at the first missing part once the viewer is less
   than 20 parts (80 s) away from it, or at once if a player is already asking for it. A run also ends when the viewer
   has gone back behind a gap: when a part at or after the one last asked for, but before the one being made, has been
   missing for more than 1 s. The next run then starts by this same rule.
4. A part up to 3 beyond the one being made waits for the current run. Anything further starts a new run at once. At
   most one start per half second is caused by skipping, and the latest skip wins.
5. **A missing part** with later ones already there (a lost upload from a worker) is such a gap too, so it is made again
   by rule 3.
6. **A run that stops making progress** while someone waits is restarted once, after the longest of 20 s, five parts'
   length, or three times its own slowest part. A run's first part gets 40 s, because 4K HDR on a busy CPU can need more
   than 20 s for it. Paused time doesn't count. Slow but moving is not stuck. A worker counts as gone only when nothing
   at all arrives from it, not when it is slow.
7. **A part that was cut short** because the source file dropped out is thrown away and made again. The converter
   reports success in this case, so its exit code can't be trusted. The same goes for empty files, which it leaves when
   the disk is full.
8. **After a failure** the next request may try again, with a growing delay, and stops after a few identical failures.
   It doesn't try again while the disk is full; the log and dashboard say "The segment disk is full".
9. A request waits at most 30 s, then gets "not ready yet, ask again" (503) instead of today's internal error (500)
   after 45 s. Requests from players that have gone are dropped. The web player drops a request after 10 s and asks
   again up to four times, so a dropped request followed by the same one is neither a skip nor a player that left.
10. A quality the player has left never starts converting by itself.

Limits given in parts are for the default length of 4 s. At another length the same seconds of film apply: 45 parts are
180 s, 20 are 80 s, 3 beyond are 12 s, four parts are 16 s, half a part is 2 s. A run's first part gets 40 s or ten
times its length, whichever is longer.

Copied video (repackaging) and Live TV keep their present code.

## Part 3: pause on Windows, and make room

**Pausing.** The machine that runs the converter decides how: keys on Windows, the present signals everywhere else. For
the keys, the converter must be started with its input open and without `-nostdin`, on the server and on a Windows
worker (which removes it after checking the command). The messages to workers don't change, so a Windows worker pauses
too once it is updated, and an old one carries on as today. The present limits stay: pause when more than 45 parts (3
minutes) ahead, go on below 20. Prepared starts stop after their first parts on Windows as well.

- A conversion is paused while at least one reason holds: far ahead, prepared and waiting, or giving room. Clearing one
  reason never cancels another. A restart clears them all.
- Stopping always ends the converter at once, without resuming it first.
- The converter's own "Transcoding is paused" line is never shown or stored as an error.
- If a converter ignores the key (someone's own ffmpeg on Windows), it runs on as today and the log says so once.
- A worker that hears nothing from its server for 60 s ends its conversions and reconnects, so that a paused one can't
  be left behind.

**On Windows only conversions pause, not repackaging.** A repackaged film's skip range grows as it is written, and today
Windows writes it all in minutes. Pausing it would make long skips worse. A repackaged film that is only prepared does
wait for Play, then runs on at full speed.

**The trade on Windows.** In return for not converting hours of film nobody watches:

- A skip more than about 3 minutes ahead starts a new run: about 2 s on the test machine when nobody else is converting,
  more when others are. Today it can be instant, because the film was already converted to the end.
- A conversion lasts as long as the film is watched, not a few minutes, and keeps its place on the graphics card for
  that time, as on Linux. The limit of conversions at once (4 unless the admin changed it) already counts every
  converted film that is open, finished or not, so that doesn't change.
- The source file stays open for that time, which may keep Sonarr or Radarr from replacing it on Windows until the film
  ends. This isn't tested yet and is part of the Windows check.

The release notes say this.

**Making room.** A conversion asks for room when its lead is under 8 s in the first 20 s after a start, skip or quality
change, or when its player is running short (defined in part 4; at most 20 s per ask). Meanwhile every other film
conversion on the same machine with a lead of at least 16 s is paused, until its own lead is down to 8 s or nobody needs
room. One viewer can ask for at most 20 s of room in any minute, so that somebody who keeps skipping can't starve the
others. A film with a lead under 16 s doesn't give way, so films started at the same moment get no help from this. One
exception: players fill their buffer first, which keeps the lead near zero although they have plenty. So a film also
gives way while its player has at least 30 s in hand (the estimate from part 4), until that is down to 16 s. This counts
only once the player has reported a position since its last start or skip. In Auto quality it counts only for the web
player: the players in the phone and TV apps choose the size themselves and could take the wait for a slow network. A
film that is giving way doesn't ask for room. Prepared starts nobody has pressed Play on, and qualities a player has
left, give way at once. Otherwise nothing is held while a player is waiting for it. Live TV, downloads, Play To and
repackaging neither ask nor give.

*Corrected 2026-12-25, as built:* a quality the player has left ends by itself, and the qualities of one film never make
room for each other, so with one film alone nothing is ever held. Once a film has had its 8 s of lead, it asks again only
below 4 s. A film that was let go is left alone for 2 s, except by a film that nobody has been held for since its start.
The 20 s count only while a converter really stands still.

## Part 4: keep up

**Running short** means: a player is asking for a part that isn't finished, and it has less than 10 s of film left in
hand. What it has in hand is an estimate: from where the viewer is now (the position last reported, plus the time since
then while playing) to the end of the last part sent. Players report every 10 s. An open request alone isn't enough,
because players fill a 30 s buffer and ask ahead all the time. If a player never reports a position, only the faster
setting may follow.

1. **Measuring.** For each run, Vibe adds up how far each finished part falls behind the film's own speed. A part made
   faster than the film only works off earlier delay; it is never saved up as credit, or an hour of fast converting
   would hide a real slowdown. No single part counts for more than half of the delay a step needs, so one hiccup or a
   sleeping PC can't trigger a step. Pauses, restarts and the first part of a run don't count.
2. **First step: a faster setting, same size.** CPU conversions only, here or on a worker. When a player is running
   short (or asks and never reports) and the run is at least half a part behind a speed of 1.1x, go on with the
   "superfast" setting. It was about 1.4 times faster at 1080p and 1.2 times at 720p, with almost the same picture, and
   the player sees one unbroken stream. If the admin's setting is slower than "veryfast" and the stream is fMP4, use it
   from the next film instead: the stream header would differ.
3. **Second step: a smaller picture.** Two thirds of the height each time (1080 to 720 to 480), at most twice, never
   below 360. Only when all of this is true:
   - the run is really slower than the film: under 1.0x on average over its latest four parts, and half a part behind;
   - the player is running short;
   - making room was tried first and didn't help, or this machine can't pause. It didn't help when the player is running
     short and its 20 s for this minute are used up, or when no other film could be paused;
   - for a local file, reading isn't the bottleneck (a short read test ahead of the position);
   - the film converts on this server, not on a worker. A slow worker may just have a slow connection.
4. **Where it may happen mid-film:** only in Chrome, Edge and other Chromium browsers playing through hls.js with
   MPEG-TS segments, because that is where it was tested. The web app says so in its start request. Everyone else
   (Firefox, Safari, TVs, phone and TV apps, Jellyfin apps, Roku) keeps the size for this film and starts the next one
   at the size the server can manage.
5. **In Auto quality** the film is already offered in several sizes and the player moves between them. There the player
   stays in charge: the server only uses the faster setting inside a size and never changes a size itself. When the
   second step would have applied, it remembers the smaller height, and the next film's list of sizes stops there. The
   smaller picture in this film is for *Original* and hand-picked quality, where the player has nothing to switch to.
   The players' own switching stays as it is.
6. **Graphics cards** skip the first step. A film is never moved to another card or to the CPU because it is slow.
7. **The server never goes back up during a film.** Every change is a restart, and going back up brings the problem
   back.
8. **Remembering.** Vibe remembers the setting and the largest height a device manages, per kind of work (output format,
   source above 1080p, HDR, burned-in subtitles) and with the number of conversions running at the time. New films start
   there when at least that many run. It is kept in memory only and forgotten on a restart, a change of the transcoding
   settings, a new hardware test, or when a film at that level, with at least as many others running, has plenty to
   spare.
9. **Quality picked by hand** (or Original) is the most the viewer gets, and the same steps apply.
10. **What people see.** The dashboard shows one note per film, for example "Picture lowered to 720p: this server could
    not convert 1080p as fast as it plays", or "Reading the file is slower than playback: check the disk or network
    share". A viewer who starts at a remembered smaller size sees it in the player's statistics.

*Added 2026-12-25, as built:* point 3: the smaller picture waits for a part that is more than half done, and making room
counts as tried when nobody could give any for 4 s on end, or after a minute of asking. A film from an address (an IPTV
provider's) counts as one on a worker there, and teaches the next films nothing. Point 8: sizes are remembered as
those of a 16:9 picture as wide, so that wide and narrow films can go by them; and every conversion of a picture on the
device counts as running, live TV, downloads and Play To included.

A 4K HDR film on the CPU alone will still stop on a small server: decoding it takes most of a 4-core machine. The note
then tells the admin to turn on hardware conversion. Part 1 avoids most of these.

## How the parts fit together

- One place decides pausing, one definition of lead, one way to restart, so that two rules can't act on the same
  converter at once. When a part finishes: first "keep up", then where to continue.
- A paused or waiting conversion is never judged slow.
- After a smaller picture, parts already converted at the old size are still used.
- A film waiting between two runs keeps its place on the graphics card until the session ends.
- The file choice doesn't look at the remembered speed. Prepared starts and Play must always agree.
- One debug line per decision (start, pause, room, step, restart, and why), with the session's id.

## Order, checks and release

1. **Windows check first**, on GitHub's Windows machine with the shipped `ffmpeg.exe`: pause, resume, pause before the
   first part, end while paused, Vibe killed while paused, a run that ends exactly at a finished part, and replacing a
   source file while a paused converter has it open. If pausing fails there, parts 1, 2 and 4 still ship, without the
   pause on Windows.
2. **Choose the right file** (server, web and the phone and TV app together). Tested with the real order of requests the
   web app and the updated phone app send when a viewer changes quality or sound, skips, casts, pauses for an hour, or
   leaves and comes back, and with the requests of the apps installed today, which must get today's answers.
3. **No freeze after skipping.** Before pausing on Windows, because pausing without it would bring the freeze there in
   its worst form, and because a converter that lives for the whole film must survive a sleep or a dropped network
   share.
4. **Pausing, then making room.**
5. **Keeping up:** the faster setting, then the smaller picture.
6. **All together** on the Linux rig: three viewers with different qualities, one skipping about while another starts.

Each fix starts with a test that fails today. The measurements above are repeated before release:

| Check (same test machine) | Today | Must be |
|---|---|---|
| Start beside three other films that are each 20 s ahead | 8.5 s | under 3.5 s with keys, under 2.5 s with signals |
| Skip ahead, back, then to the end of the converted part (10 times) | 67 to 82 s and errors | no wait over 5 s, no errors (accepted: up to 5.3 s when the server converts at exactly three times the film's speed) |
| 4K HDR file with a 1080p copy, H.264-only browser | converts the 4K | converts no picture |
| One viewer skipping every 5 s beside three others, 5 minutes | – | the others stop no longer than without making room |
| Encoder at 1.05x real time, 10 minutes | – | never a smaller picture |
| Encoder at 0.9x, player in a browser | stops repeatedly | at most one more stop after the first step |

**On the owner's PC before release:** a trial build, made by the release workflow without publishing it, and about ten
minutes: pause a film for five minutes, skip ahead and back, two films at once, a 4K title that has a 1080p copy, and
close Vibe mid-film. Nothing here has run on a graphics card yet, so this check can't be skipped or replaced by a test
on GitHub.

Then one release, 1.0.57 or the next free number, with release notes in all five languages, and the app update with it.

## Left to the builder

- File layout, names and types. New pure modules for the file choice, making room and speed measuring are suggested, so
  that they can be tested without a converter.
- How a run is told to stop at a finished part: `-t` for conversions on this server. For workers, let the server end the
  run, so that their command list stays as it is.
- Accepting a worker's last upload for a few seconds after its run ends.
- Noticing a part that was cut short: a dropped source can leave no error at all, so compare the length of a run's last
  part with its planned length (seen in 4 of 6 tries on a worker, with up to 3.5 s of film missing).
- The answer once Vibe has given up on a part: a 4xx code, not a 5xx one. The web player keeps retrying a 5xx for about
  two minutes, but should start a new session after a 4xx within about 10 s (calculated from its code, to be tested).
- A missing part that a player is still waiting for counts as a gap even if it has asked for later parts since, unless
  the viewer has skipped away.
- The film in hand is estimated at the playback speed the player reports, if it reports one.
- The "1.05x, never a smaller picture" check is also run without the faster setting, as on a graphics card.
- A film opened in an external player can't report a failed copy, so it keeps "Play here instead" as the way out.
- The exact wording of notes, and their translations.
- Updating `CODEMAP.md`, `docs/PLAYBACK.md`, `docs/PERFORMANCE.md`, `docs/REMOTE_TRANSCODING.md` and `docs/decisions.md`
  ("Original quality" now means "without converting", which can be the 1080p copy).

## Calls made by Claude, for the owner to check

1. A smaller picture is allowed even when the viewer picked the quality by hand, after the faster setting was tried.
2. A 720p copy never replaces a 1080p conversion, but a 1080p copy is good enough in Original and Auto, even on a
   sharper screen. Picking the 4K quality by hand still converts the 4K file.
3. When every copy needs converting, convert the 1080p one rather than the 4K HDR one.
4. A copy with fewer sound channels than the device would have got is not used, even if that means converting.
5. Two copies must be within 2 s of the same length. Fewer copies qualify, but Skip intro, resume and watch parties stay
   exact. The dashboard shows which copies were left out and why, so the trial will tell whether 2 s is too strict.
6. The trade on Windows: a far skip takes about 2 s or more, and the graphics card and the source file stay in use for
   as long as the film is watched.
7. The phone, Android TV and Fire TV apps get the file choice with an app update; uploading the iPhone one needs the
   owner's Mac. Roku follows with its next channel version.
8. The owner tries a trial build before release.
