# Vibe Worker: other computers help convert films: design

Date: 2026-12-25 · Status: approved by the owner on 2026-12-25 · Step 2 of 4 (server fixes, **Vibe Worker app**, apps and
workers elsewhere, copies prepared ahead)

## In short

Vibe Worker is a separate Windows app for the other PCs in the house. You install it, it finds your Vibe server by
itself, you approve it once, and from then on it takes conversions off the server. It works on PCs **with and without a
graphics card**. It comes in two releases:

- **Release A, the groundwork on the server.** Films survive short network drops and can change computers without
  stopping where the player allows it. A graphics card that fails no longer takes its whole PC out. Faults found on the
  way are repaired. This already helps servers with several cards, and workers started by command as today.
- **Release B, the app.** Setup program, setup pages, finding the server, approving, the speed test, sharing the work,
  the "Other computers" section in Admin, updates.

Both only add to the database, so going back to the version before stays possible. Pictures of the pages were shown to
the owner together with this text.

## Why

The owner asked for "a separate worker app that allows leveraging other machines on the network to handle transcoding
and lighten the load or load balance", with "an installation wizard same as the server" and "auto discovery of
workers/servers on the network to allow pairing". On the PCs: "Some will, some won't" have a graphics card, "we need to
have compatibility for both options".

Today a worker exists only as a command (`vibe worker --server … --key …`). In the way of the wish stand:

| Today | Effect |
|---|---|
| Basic mode, which is the default, never uses a worker | Pairing one changes nothing until the admin finds Advanced mode and adds it to a list |
| The limit of 4 conversions counts workers' films too | A worker adds no room: a fifth viewer is refused |
| Nothing knows how fast a computer or its network is | A slow helper makes its viewer's film worse |
| A connection to a worker that closes for one second ends every film on it | Films move away for good, or stop |
| A card that fails is offered to every new film again; after a new hardware test the whole PC may be left out | A PC with a working processor gets nothing |

## Goals

- From starting the setup program to "You're all set" by pressing only the suggested buttons on the other PC and one
  Approve in Admin, on a normal home network, without typing an address.
- A PC without a graphics card is a full helper. No screen, badge or log line treats it as a fault.
- Work goes to whoever has most to spare, and the server's limit only counts what the server itself converts.
- A network drop of up to 30 s isn't noticed when the viewer has at least that much film in hand plus the few seconds
  the worker needs to come back.
- Losing a helper for longer costs no stop where the player allows it, and one short stop in Vibe's other players.
- The person using the other PC doesn't notice Vibe, or can pause it with one press.
- After a server update the helpers follow by themselves, or with one press when automatic updates are off.

## Non-goals

- Helpers outside the home network, Tailscale included (step 3), copies prepared ahead (step 4).
- Mac and Linux setup programs. The command stays there and in Docker, and gets everything in release A.
- Live TV, films from a provider's address, films that are only repackaged, films with a text subtitle drawn into the
  picture, converted downloads and Play To. They stay on the server, as today. The setup pages say so.
- Splitting one film between computers, shared folders, waking sleeping PCs, schedules, one helper for two servers.
- Signed programs. Windows will warn about an unknown publisher, as it does for the server.

## Anti-goals: these would mean failure, even if it technically works

- **Somebody's computer joins without the owner's yes**, or a stranger's computer gets in unnoticed.
- **The owner's server stops updating**, or its setup program, icon or updater behaves differently than before, apart
  from the two points under Approaches.
- **A viewer's film is worse** because a helper took it than it would have been on the server.
- **The other PC feels slow** to the person using it, or doesn't sleep any more although nothing is converted.
- **A PC without a card, or with a failed one, stands in the list and gets no work** although its processor could do it.

## Constraints

- `docs/decisions.md` 2026-12-01: a worker connects out to the server, opens no port to the network, needs no shares,
  and runs only commands that pass its own strict check. Unchanged.
- Old and new versions work together: a worker started by command with a `vw_` key converts as today with a new server,
  and a new worker works with an older server as far as that one can.
- A lesson from step 1 (`docs/lessons.md` L11): a pass on Linux proves nothing about Windows. GitHub's Windows machine
  has no graphics card, and this team has none either. What only the owner's PCs can show is listed under "Before it
  goes out".
- Tried on 2026-12-25 with version 1.0.58, on Linux, with made-up films: the behaviour in drops, the change of encoder
  in a running film, the speed of processors. No graphics card, no real film and only Chromium were available. Numbers
  marked *(start)* are starting values that nobody has measured yet.

## Approaches

How the app is delivered. The owner chose the first on 2026-12-25.

1. **A separate app** *(chosen)*: its own small setup program and icon, setup pages in the browser like the server's. A
   second download, built and tested with every release. The server's updates stay untouched and its setup program
   changes in two small points only: it locks a program folder outside `Program Files` in tray mode too (A1, 13), and it
   adds one firewall rule (B2).
2. **One setup program that asks "server or helper"**: one download, but a PC can only be one of the two, and the
   program that updates the owner's server would have to change.
3. **A new, small program that only converts**: perhaps 25 MB smaller, but the hardware tests and the command check
   would be written and kept twice.

"Separate" means separate for the user: the same program inside (`vibe` in worker mode), packed under its own name with
its own icon program, folders, settings and updater.

## Calls I made for you

Everything here follows from what you asked for or is the choice I'd make. Say so if you want one changed.

| # | Call | Instead of |
|---|---|---|
| 1 | **Approve is enough.** The computer then shares work at once, in Basic mode too. This changes the decision of 1 December that Basic uses the server's own method only. | You would have to switch to Advanced and add it to a list |
| 2 | **The limit of 4 conversions counts only the server's own.** Each helper takes what it has the speed for. | A helper adds no room |
| 3 | **Graphics cards first, then the helpers' processors, then the server's processor.** The server keeps a film that it would do more than twice as well. For each computer you can choose *Automatically*, *Only when the server is busy* or *Never*. | The server fills up first and helpers mostly idle |
| 4 | **You press Connect on the other PC, then Approve on the server.** Both show the same 6-digit code. | Joining without a press (wrong server in a house with two) or typing the code |
| 5 | **Setup suggests "background service"**: the PC helps from the moment Windows starts. The icon by the clock comes with both choices. | "Tray app" first: it helps only while you are signed in |
| 6 | **Vibe gives way to the person at the PC**: lower priority always, a Pause button, no new films on battery, during a full-screen game only when no other computer can do it comfortably, and a switch *Convert only when nobody uses this computer*, off at first. | Using everything, as today |
| 7 | **Helpers update themselves to exactly the server's version** when the server's switch *Install updates automatically* is on; otherwise with an Update button. A server that can't update itself (Docker, Linux, portable) shows this switch under Other computers. | Updating each PC by hand |
| 8 | **Names:** the app is "Vibe Worker" in every language, the section in Admin is "Other computers" instead of "Remote workers". The setup program is in English like the server's; its browser pages come in all five languages. | |
| 9 | **Advanced mode:** Approve puts the computer's devices at the end of your list, cards first, where you can move them or take them out. Nothing else in the list changes. The new way of balancing, "Automatic", uses the rule in B4 among the devices in the list; the other ways go on by your list. | Changing your list, or approving without any effect |
| 10 | **Basic mode keeps your chosen method** for the server itself, with its processor behind it. Computers paired by command before the update stay off in Basic until you press *Use it*. | Changing setups silently |

---

# Release A: the groundwork

## A1. Repairs

Found while preparing this, and checked again in the code of 1.0.58. Each gets a test that fails before the repair.

1. The server's own processor in an Advanced list is counted under another name, so its limit and "fewest films" always
   see zero films there.
2. The search for another machine ends at the server's processor. Machines after it in the list are never tried.
3. When HEVC fails on a worker, the step to H.264 asks what *this server* can make, not the worker. Every machine makes
   H.264, so that step is always open.
4. In Auto quality the limit on extra encoders comes from the server's method, also when a worker converts.
5. On a PC with an Intel or AMD card besides an NVIDIA one, Vibe may address the NVIDIA card by the wrong number. NVIDIA
   counts only its own cards.
6. NVIDIA's limit of films at once is written as 8 for each card. NVIDIA's current figure is 12 for the whole PC; check
   it against their table when building.
7. Workers refuse every film whose DTS sound is copied, because the option `-bsf:a dca_core` isn't on their list. Allow
   exactly that one.
8. A machine that isn't reachable uses up a film's three tries within about 4 s. It must not count as a try.
9. The hardware test does the cards first and stores its result only at the end, and one program that can't be ended
   blocks this test and every later one. Test the processor first and store each result at once. A test is over for Vibe
   when its time is up; a result that isn't complete is marked so, and the rest is tested later.
10. A worker sends its old hardware report for ever. Compare the list of cards, their driver versions and the way it
    runs (background or signed in) at every start, and test again what has changed. On Windows that means also asking
    for the driver version, which Vibe doesn't do today. No answer from Windows is not a change: the last list stays
    valid.
11. The help and `docs/REMOTE_TRANSCODING.md` promise that a film always carries on elsewhere. Say what is true (A2).
12. Without a card the test says "No working hardware encoder was found, so transcoding stays on the CPU", which reads
    like a fault. New text: "Converts with its processor." The web and phone apps translate that text by its wording, so
    both need the new one.
13. **The server's own setup program** protects a program folder that somebody picks outside `Program Files` only in
    background mode. The tray mode gets the same protection.
14. Making a key for a worker accepts an admin's API key and leaves no line in Activity. It needs an admin signed in on
    a device, and a line.
15. The test rig's 4K HDR film has lost its HDR mark, so Vibe probably treats it as ordinary 4K. Mend it and measure the
    figure of 5.7 processor-seconds in `docs/PERFORMANCE.md` again.

## A2. Films that can change machines

**What was tried.** Films come in two forms. One (MPEG-TS: H.264 picture with AAC or MP3 sound) moves between machines
without a stop. The other (fMP4: HEVC or AV1 picture, or H.264 with AC-3, DTS or FLAC sound) has one header for the
whole film. When another encoder carries on under the first header, Chromium stops with a decode error, its two repairs
fail, and it starts again: 4.5 and 9.6 s standing still. That can happen today without any worker, when a card fails.

**The form is settled once for each film**, before its first part, and holds for all its qualities and every later
machine. Today each quality settles it for itself, so an Auto film can end with missing parts when a card fails between
two qualities. A film settled as H.264 with AAC or MP3 is always MPEG-TS and stays H.264 on every machine. (Today it
becomes fMP4 as soon as any card in the list could make HEVC, and loses its freedom to move.)

**A header with each part.** Players that can do it get the header named again before every part, and each part's header
is the one of the run that made it. In Chromium a film then moved to another encoder and back without a stop, also to
another codec.

- The player says so when it starts a film, in a field of its own (`headerPerPart`), also in Auto. At first these are
  the players that may change the picture's size today: hls.js in a Chromium browser that isn't a TV.
- For them every list (`vodPlaylist`, `renditionPlaylist`) has an `EXT-X-MAP` line before each part. A request for the
  header of part *n* waits for part *n*, like the part itself.
- The server keeps each run's header under that run. Workers' uploads too: today every run sends `init.mp4`.
- The next machine may then also make another codec, so a film that a card made in HEVC goes on in H.264 on a PC without
  a card.
- **HEVC waits for a real PC.** No browser here can play HEVC, so this was only tried with other codecs. Until it has
  been seen on a PC with a card ("Before it goes out"), films in HEVC keep one header in Chrome and Edge too, and are
  treated like those of the other players.

**All other players** (Safari, the iPhone and Android apps, TVs, Jellyfin apps): before the first part of a new run goes
out, its header is compared with the one already sent, byte for byte.

- The same: carry on. Two processors with the same FFmpeg version made the same header in the trial (on one computer).
- Different: the film can't carry on. The player uses up what it has in hand, then gets the answer "start again" (410).
  Never earlier, because the player throws away what it has in hand when it gets that answer.
- Vibe's own web player and apps then begin a new session at the same place: one short stop. On the iPhone and Apple TV
  that may take up to 30 s of standing still, which is when the app notices today; nobody has tried it. Jellyfin apps
  decide for themselves, and there the film may end with an error, as it does today.
- The Roku app starts again only once in a film today, and the second time says "Playback failed". It gets the phone
  app's rule: again after each such answer, at most 5 times in 10 minutes.
- Chromecast isn't concerned: it only gets films that move freely.

Each player that passes the test on a real device can join the first group later, without a change of design.

## A3. A card that fails takes out only itself

- **Every computer always offers its processor**, and beside it each card that passed its test. (The server in Basic
  mode: the chosen method and its processor.)
- When a run fails on a card, the easier ways on the same card come first, as today: tone mapping, subtitles and
  decoding by the processor, then H.264. Only when these fail too, and neither the film, the disk nor the network is the
  cause, is the card **set aside**: offered to nobody until it passes its test again. A run that gets stuck a second
  time on a card counts as such a failure, if the worker can be reached and the film can be read. Having no free place
  for another film (NVIDIA's limit) doesn't.
- The film goes on at that PC's processor or elsewhere, as far as A2 allows.
- The card is tested at once, after 1, 5 and 30 minutes, then every hour, and at each start of Vibe on that PC. If it
  fails in a film again within a day of passing, it stays aside for at least an hour, then twice as long each time
  *(start)*. Such a test tries only that card with one short conversion and leaves the other devices' figures alone.
- This holds for the server's own cards too.
- In an Advanced list, the PC's processor stands in for the card meanwhile: behind the last graphics card that is left
  and before the first processor of the list, whatever the way of balancing. With no other card left it stands where the
  card was. Not when *CPU fallback* is off or the processor has an entry of its own. (Changed on 2026-12-27. Until then
  it took the card's own place, and films began on it while another card that works had nothing to do.)
- One line in Activity, no pop-up. The computer's entry says: "NVIDIA GeForce RTX 4070 hasn't worked since 14:05. This
  computer goes on with its processor." The second sentence is left out while another card of the list takes its films.

## A4. Films survive a short drop

**On the worker**

- Its converters no longer end when the connection closes. They go on for up to 120 s, or until the server ends them.
- A **relay** inside the worker stands between FFmpeg and the server, on 127.0.0.1 only. It takes each finished part
  whole, sends it on and repeats it until the server has it, and it goes on reading the film at the byte where it broke
  off. It is needed because FFmpeg takes a broken connection for the end of the film: in the trial it reported success
  with 25 of 31 parts missing. With the relay every file arrived byte for byte, closed or silent, 2 s or 30 s.
- The server's command is checked first, exactly as today. Only then does the worker put the relay's address in. The
  relay always uses the very address that the control connection is using.
- A line that stands still for 10 s is dropped and opened again; opening one takes at most 3 s. "Not found" from the
  server means the run is over; "not now" means wait and ask again. "Disk full" is passed on once. At most 256 MB wait
  in memory (a 30 s drop needed 11 MB), after that FFmpeg waits. FFmpeg's reading never ends early unless the run is
  over.
- It gives its connection to the server up after 10 s without a word (60 s with older servers, which speak less often)
  and tries again after 1, 2, 4, then every 5 s for 2 minutes, later up to every 30 s. Each try gets 3 s, and the pause
  counts from the start of the try. (Added on 2026-12-27: 15 s while it has no conversion, since looking up a name can take
  longer than 3 s. When another program has taken its place with the same key, it says so and tries again after a minute.)
- It tells the server whether it waits for the network or for its converter, so a slow line is no longer mistaken for a
  slow converter (backlog).

**On the server**

- A run whose worker is gone is **away**, not ended. That begins when the connection closes, or after 10 s without a
  word (workers that can do this are asked every 5 s). Meanwhile the clocks for "stuck", "upload lost" and "gap" stand
  still.
- What happens next depends on the film **in hand**: what the player has (the estimate from step 1) plus the parts after
  it that lie finished on the server.

| | Can go on elsewhere without a stop | Can't |
|---|---|---|
| Worker back in time | goes on there, nothing noticed | the same |
| 15 s in hand left *(start)* | moves to the next machine | tries one with the same kind of encoder and the same FFmpeg version, and compares the header |
| Used up | – | "start again" (while the worker is away, only after 5 s of that *(start)*); new session at the same place |
| 60 s away *(start)* | the run counts as lost | the run counts as lost; the film in hand is still used up |

- If the film in hand isn't known, or not to be trusted (Auto on phones and TVs), 15 s count from the player's first
  request for a missing part; a film that can't go on elsewhere gets "start again" then.
- **The right-hand column holds for every reason**: a worker that is away or says goodbye, a card that failed, or a
  helper that is too slow while another machine would do better (B4).
- When the worker returns it names the runs it still has. The server says which to keep, end or pause. A wanted run that
  the worker doesn't name starts at once. Workers of older versions name none, so their films end as today.
- A worker that goes on purpose (sleep, shutdown, update) says goodbye, and its films that can move do so at once.
- **Remove works on the server at once**, whatever the computer does: its connection is cut, its runs end, their tokens
  stop working, and there is no "away".
- A film that has moved stays where it is. It may go back at a skip, if it can do so without a stop and the rule in B4
  chooses so.
- In release A the next machine is chosen in today's way, from release B by the rule in B4.
- After a server restart films start again at the same place, as today.

**What this can't do.** In the first moments of a film, or right after a skip, little is in hand. Film in hand grows by
(speed − 1) seconds each second: at 10 times playing speed 30 s are there after about 3 s, at 2.5 times after 20 s, at
1.5 times after a minute. A drop then can still show, on slower helpers more often.

---

# Release B: the app

## B1. What it looks like

The setup program (English): licence, folder, how to run, start.

```
How should Vibe Worker run?
  (•) As a background service: helps from the moment Windows starts
  ( ) As a tray app: helps only while you are signed in
      [x] Start Vibe Worker when I sign in
  Both show an icon next to the clock.
```

Then the browser opens the setup pages, in the look of the server's own: *Welcome · Server · Approval · Hardware test ·
Done*. The main way through:

```
Welcome    This computer will convert films for your Vibe server. It reads each film over the
           network and keeps no copy.
           Name of the computer [Garage PC      ]                              [Get started]
Server     Vibe at home · 192.168.1.20 · Vibe 1.0.60                               [Connect]
           ‹Search again›  ‹Type the address›
Approval   Waiting for approval                                                     482 913
           On Vibe at home, an admin opens Admin → Overview and approves this computer.
           Both must show the same code.                             [Open Vibe at home]
Hardware   Garage PC is ready to help.
           It converts with its processor: about 2 Full HD films at a time.
           4K HDR films go to other computers when they can.
           Network to Vibe at home: 640 Mbit/s.
           [ ] Convert only when nobody uses this computer                        [Continue]
           ‹Details› ‹Test again›
Done       You're all set. Garage PC now converts films for Vibe at home when it is needed.
           Live TV and some other films are still converted on the server.  [Show the status page]
           Vibe at home lists this computer under Other computers. ‹It isn't there›
```

**The hardware page is one page for every PC.** With a card it says "NVIDIA GeForce RTX 4070 works: good for 4K films."
and mentions the processor under Details. Without one, only the processor's line appears, and never the word "only",
"no" or "fallback". The line about 4K HDR appears when the PC reaches less than 1.3 for it. While the test runs, the
page says "Testing Garage PC. It converts a short test picture and measures the network to Vibe at home." The number of
films is the speed divided by 1.5, rounded down. ‹It isn't there› disconnects, forgets that server's key and goes back
to Server.

| State | What the page says |
|---|---|
| A card is there but doesn't pass | the processor's result, then "Its graphics card (NAME) can't convert films. ‹Why?› ‹Test again›" |
| Tray app over Remote Desktop, with a card | "The graphics card can't be tested over Remote Desktop. Vibe Worker tests it when you sign in at the computer. Until then it converts with its processor." |
| The card works only while signed in | "[Stay in the background and use the processor] (picked) · [Use the card: help only while you are signed in]" |
| Slow processor, speed 1.0 to 1.5 | "It converts with its processor: one Full HD film when the other computers are busy." |
| Speed below 1.0 | "Full HD films are too much for this computer. It helps with smaller ones." |
| The test doesn't finish | "Garage PC helps with what was tested so far", tries again in 10 minutes |
| Slow network, and the PC itself would manage 4K | "Large 4K films go to other computers or stay on the server. A cable helps." |
| No server found after 10 s (keeps searching) | is the server on, same network, set the network to Private on the server's PC, type the address |
| Several servers | the list, one to pick, then Connect. Two answers with the same id from different addresses are both shown |
| Server found but its page can't be reached | a firewall on the server's PC probably blocks the port |
| The server's certificate isn't accepted here (https) | says so, and suggests the plain address at home. The check is never switched off |
| The typed address isn't a home address, or a proxy passed the request on | says so, suggests the server's plain address at home, and names pairing by command for the rest |
| The search found a server that says it was reached at another address (mostly Docker) | "Type the address with which you open Vibe at home in your browser", with the field open and empty |
| The typed address leads to a server that says it was reached at another one | shows both addresses: "This is normal when Vibe runs in Docker or behind a proxy. If it doesn't, stop here." [Stop] [Go on] |
| This PC is the server | "Vibe Worker is for other computers: here it wouldn't take any load off." |
| Versions don't fit | update the server first, or update this app. It keeps its pairing and tries again |
| Declined, nobody answered within 10 minutes, too many waiting, new computers switched off | what happened, when to try again, and Ask again |
| Windows puts this PC to sleep by its power plan (on Done) | "Windows puts this computer to sleep after 30 minutes without use. It helps only while it is awake." |

**The same page later is the status page**, opened from the icon: Ready, Converting 2 films, Paused, Waiting because
somebody uses this computer, On battery, Can't reach the server, Removed by an admin, Update ready, with Pause, Test
again and Change server. Never film titles: the person there may not be allowed to see them. On a PC without a card,
Ready adds "Helps when the other computers are busy", if another machine has a working card. A Windows message pops up
only when the computer was removed, the server doesn't recognise it any more, or an update went wrong (B6).

**In Admin** (web, and the phone app with its next update):

```
Garage PC wants to help convert films
Windows · 192.168.1.31 · asked from your home network · just now
Approve only if that computer shows the same code. It can then read the films it converts.
Code  482 913                                                         [Decline] [Approve]
```

It appears on Overview, in the bell and in Transcoding → Other computers. That section lists every computer: Ready,
Converting, Paused, On battery, Asleep since, Not reachable since, Needs an update, with what it converts with
("Processor: Intel Core i5-8500, 6 cores · about 2 Full HD films at a time") and *Use it*: Automatically / Only when the
server is busy / Never, Pause, Rename, Test hardware again, Remove. These save at once, without "Save changes". Below
the list always stands *Add another computer*: the two steps, the download, "Linux or Docker: pair with a command", and
the switch *New computers may ask to join*, and on servers that can't update themselves *Update the other computers
automatically*: the same setting that a Windows server shows on its Updates page. It also names computers that have Vibe
Worker but where nobody has pressed Connect yet. The dashboard names the computer that converts each film, in every
mode. The hint under Basic changes to "One hardware method on this server, with the CPU as the fallback. Approved
computers take their share."

## B2. Finding the server

- The worker asks the network by broadcast on **UDP 8484**, once for each IPv4 network card: at once, after 1 s, then
  every 3 s while the page is open. A question is exactly 512 bytes. The answer is never longer, goes to home addresses
  only, and holds protocol number, server id, name, version and web port. The worker uses the address the answer came
  from, then reads `/api/v1/system/info` there and compares the id, which also proves that the web port can be reached.
- **Typing the address works** wherever the two computers reach each other by home addresses: Docker, other subnets.
  Over Tailscale or a public address, pairing goes by command as today.
- An unpaired worker also asks once a minute with its page closed, during the first day after setup. Its question
  carries its name, so Admin can show it: at most 10 names, 60 characters each, as plain text, forgotten after 3
  minutes, and none while the switch for new computers is off.
- The server's PC needs one more firewall rule. The server's setup program adds it at the next update, in both modes.
  Portable zip and Linux users open the port themselves or type the address. Docker users type the address, because the
  search doesn't normally reach a container.
- A paired worker that can't reach its server for 30 s searches for it by id, so a new address of the server is no
  problem.

## B3. Pairing and safety

Both sides make a key pair (Ed25519, built into Node) and exchange only the public halves.

1. Worker → server: name, computer name, version, public key, and the hash of a random number (32 bytes).
2. Server → worker: its public key, its own random number, and the address and port at which the worker reached it.
3. Worker → server: the random number. Only now does the request appear in Admin.
4. Both work out the 6 digits from the two keys, the two numbers and that address. Approve stores the worker's key, and
   the worker stores the server's.

At every later connection both send fresh random numbers; the server proves itself first, then the worker, and both
proofs cover the address again. Paired computers and their *Use it* choice are kept in a place of their own, not in the
list that 1.0.58 reads, because one record without its old kind of key makes that version fail.

| Risk | Rule |
|---|---|
| A stranger on the home network asks | Home network only, a switch to turn requests off, 3 waiting per address and 10 in all, 10 minutes each, one new line in the bell per hour at most. Only an admin signed in on a device can approve, not an API key. Asking, approving and removing are in Activity |
| Someone outside looks like home, through a proxy or Docker | A request that a proxy passed on is refused unless that proxy is on the trusted list. In a container, Admin shows only the address, not "from your home network" |
| A computer in between passes everything on | The worker compares the address in the code and the proofs with the one it dialled. Different at an address found by search: refused. Typed (Docker, proxy): shown once to confirm. The worker then remembers that this typed address leads to a server that sees another one, not which one, because a container's can change with every update. The key must still fit |
| Guessing the code | On the server 20 begun pairings in 10 minutes, 5 of them per address, each dropped after 10 s of silence. On the worker one code in 10 minutes, sooner only by a press and at most 5 times; it doesn't begin again by itself when a pairing breaks off. IPv6 counts by /64. When a limit is reached, Admin shows who keeps asking |
| A false server, or a server that was set up again | The server proves itself first, and the worker sends nothing secret. If the key doesn't fit, it keeps the stored one, goes on searching and says "Vibe at home was set up again, or another computer is posing as it". Only a press on Ask again starts anew |
| Listening on the network | No password or key travels. The hardware report and the network test each need a token for one use, given over the proven connection. Films and run tokens are readable on plain HTTP, as today; a token is taken only from the address its worker is, or was last, connected from. Any other address hears "not now", never "not found". Workers without the relay are exempt |
| A hacked server | The strict command check stays, the relay talks only to the paired server, and for updates only a version number is accepted |
| Another website in that PC's browser | The page listens on 127.0.0.1 only, accepts only that name, refuses other origins and can't be shown inside another page |
| Another person on that PC | Everyone may see the status and pause. Everything else needs the secret of the person who was signed in at setup, or a Windows admin. Setup and the icon open the page with a ticket for one use and one minute, which the page swaps for a secret kept in that tab, never a cookie |
| Held connections, wrong keys | 5 unidentified connections per address and 30 in all, 10 s to identify, refusals logged at most once a minute per address. Pairing counts towards the general request limit |
| A copied disk | A random number per program start: the second computer with the same identity is refused while the first is there |

**What remains.** An admin who approves without comparing lets that computer read the films it converts and decide their
picture; it gets no accounts, library or settings. A false server can approve a PC itself and use its computing power,
but gets nothing from the real server; the Done page helps to notice it. Somebody who can redirect traffic inside the
home network can still get in between on plain HTTP; only https prevents that. The help says all three.

## B4. Who converts a film

**Speed.** Each computer, the server too, converts 10 s of a noisy test picture with the server's own command, at the
priority films will have: 1080p on every device, 4K HDR on cards. (Pictures: `testsrc2` with noise 8 at 10 Mbit/s and
noise 16 at 40 Mbit/s, shipped as pieces of 2 s that are repeated, about 13 MB together; a repeated piece reads the same
as a long one, while without noise it reads up to 80 % too fast.) Speed is the film made divided by the whole time, the
start included. After 15 s it stops and counts what is done; a device that is through before 5 s goes on with the same
piece until then *(start)*, because on a fast card the start would weigh too much.

- Against longer runs of the same picture this read 0.90 to 1.08 of the true speed. Made-up films then ran at 0.83 to
  1.26 of the figure. Hence the margins below.
- Other kinds are worked out from the 1080p figure until a real film has shown them, on processors: 720p × 1.6, 1080p
  HEVC × 0.95, 4K × 0.42, 4K HDR × 0.34, 50 or 60 pictures per second × 0.5. Take off 20 % for sources above 30 Mbit/s
  (1080p) or 80 Mbit/s (4K). This holds for a picture of up to Full HD; when a 4K picture is made, × 0.45 again.
- On cards the 4K HDR test makes a 4K picture. Every 4K film counts like it, everything else like 1080p, and × 0.5 for
  50 or 60 pictures per second *(start)*.
- **No figure yet** (test not finished, worker of an older version): a processor counts as 0.5 for each thread, 4 at
  most, a card as 4 *(start)*. A missing network figure is left out, and missing shares count as free.
- It runs again after changes to the hardware or to FFmpeg, and when the PC is quiet if other programs used more than a
  tenth of the processor during the test.
- **Real films correct the figures**, for each device and kind of work: codec, encoder setting (normal or faster),
  source above 1080p, HDR, more than 30 pictures per second, subtitles drawn in, size of the picture made. What a film
  shows is first divided by the share of the device it had (two equal films: a half each), and counts only while neither
  the network nor a pause holds it up. The median of the last few films is used. A figure that keeps a helper from
  getting films at all is tested again after a week *(start)*.
- **Network:** 3 s each way, 256 MB at most *(start)*, at a new connection but at most once a day, and corrected by what
  films show. A figure that keeps a helper from getting films is measured again once a day.

**To spare** = the free share of the device ÷ the sum of 1/speed over all films on it, the new one included.

- The free share is what other programs leave of the processor, the processor work of films on that PC's card included.
  For a card it is 1.
- A film counts from the moment its machine is chosen until everything of it is made or its session ends, also while it
  is paused, far ahead or held to make room. In Auto each quality that is being converted counts. Prepared starts and
  qualities the player has left don't. Live TV, converted downloads and Play To count on the server's device that makes
  them.
- What the same device is playing and this start will replace (the next episode) doesn't count, neither here nor for the
  limit.
- For a film that is already running, its own share and its own place in the limit are taken off first. **At a skip or a
  change of quality it stays where it is**, unless that machine is no longer comfortable, or it takes no new films and
  another machine would take the film by steps 2 to 4, or the film had been moved away from a better step. A film that
  can't go on elsewhere without a stop (A2) always stays, as long as its machine can be reached and its device works.
- For a helper the network counts too, and the lowest figure counts: the slower of its two measured directions ÷ what
  all its films need (their own bitrate plus what comes back, about 9 Mbit/s for Full HD in H.264 and 20 for 4K); and
  once for all helpers together the server's own line, taken as the speed its network card reports ÷ what all their
  films need plus what the server is sending to viewers. If the card reports none, this one is left out.

**The steps for a new film**

1. **Who can?** Approved, reachable, not paused, not *Never*, not on battery, not in use while its switch *Convert only
   when nobody uses this computer* is on (B5); its card not set aside and with a free place (NVIDIA's limit, an entry's
   own limit); the film fits the entry's own conditions; reads this kind of film; makes the wanted codec, or H.264,
   which every machine makes; enough free memory (0.5 GB for 1080p, 1.3 GB for 4K HDR *(start)*). The server's devices
   only while the server is below its limit.
2. **Who would do it comfortably?** At least **1.5** to spare.
3. **Order among them:** graphics cards, then helpers' processors, then the server's processor; within a step whoever
   has most to spare. The server's card keeps the film unless a helper's card has more than 1.25 times as much
   *(start)*. The server also keeps it when it has more than twice as much to spare as the helper that would get it
   *(start)*, because every start and every skip would take longer there.
4. **Nobody is comfortable:** whoever has most to spare, but at least 1.0, and at least 1.3 on a processor when this
   film or one already there comes from a source above 1080p, because the faster setting gains little there. When two
   reach that and lie within 1.25 of each other: the helper, if its network has at least 1.5 and the server wouldn't use
   its card. With equal figures the order of step 3 decides.
5. **Nobody reaches that:** the server, unless a helper has more than 1.25 times as much and its network reaches 1.0. If
   the server is at its limit, a helper that has at least 1.0; else the film is refused, as today.

Choosing and taking the place are one step without a wait in between, so two films that start together never take the
same last place, and the films of a lost helper are placed one after the other.

- **The limit** counts what the server itself converts, wherever it is checked: films (a viewer once, whatever the
  number of qualities), Live TV, Play To and downloads. **A film that is already playing is never refused:** not when
  its helper is lost, not in the new session after "start again", not at a change of quality. The server then goes above
  its limit.
- **A prepared start** chooses by the same steps, is only made while there is room below the limit, and gives its place
  up to anything that really starts, as today. At Play the choice is checked again, and the film starts anew elsewhere
  if that machine is gone or has no room any more.
- ***Only when the server is busy*** means: looked at only when no device without this mark that step 1 allows is
  comfortable. A helper counts like that by itself, card and processor, while a full-screen program runs there, and when
  it was lost three times within an hour, until it has held for an hour *(start)*. Its entry says so.
- **In Advanced mode** step 1 and the limit hold for every way of balancing. *Use it* (except *Never*) and steps 2 to 5
  count only with "Automatic"; with the other ways your list decides, but a helper's device without a limit of its own
  that already has a film takes a new one only with at least 1.0 to spare, and a helper in a full-screen game or lost
  three times within an hour comes last. "The server" means its devices in the list, and its processor only while *CPU
  fallback* is on; if there is neither, the device with most to spare takes the film, a new one only with at least 1.0,
  else it is refused. If no device in the list can be reached at all, the server's processor takes it, as today. A new
  computer gets one entry for each device that passed, as soon as its first hardware report is in. A device that appears
  later is added once in the same way, and an entry that was taken out isn't added again. Computers paired by command
  before the update are marked "not chosen yet": in Basic like *Never*, with "Automatic" like *Automatically*.

**Codec.** A helper gets a film in HEVC only if the player takes a header with each part, or another machine with the
same kind of HEVC encoder and the same FFmpeg version is online. Otherwise H.264, which with AAC or MP3 sound can go on
anywhere, and with other sound on other processors. Films on the server's own card stay as they are.

**A film moves only**

- when its machine is lost, says goodbye or fails; or
- when its converter or its line is slower than the film, the viewer runs short, making room didn't help, nor the faster
  setting (tried only when the converter is what is slow), the server can read the film fast enough, and another machine
  would take it by steps 2 to 4 with at least 1.25 times what it gets now. For this the server may go above its limit;
  or
- when its PC is in use with that switch on, paused or on battery (B5), if it can move without a stop.

As long as another machine can take it, it doesn't go back to a device that was too slow for it or failed in it, nor to
a computer whose line was too slow, neither at a skip nor in the new session after "start again". And it never moves
just to even things out.

If no other machine would take it, a film whose *converter* is too slow gets the smaller picture, on helpers too, as far
as step 1 of this project allows it on that player. "Making room" now goes by device, not by computer: a film on a card
isn't held for one on the processor.

**Examples** (also tests). Full HD films and pictures, wired network, server's limit 4. Speeds: card 10 (assumed, no
card was measured), processor with 4 cores 2.5, with 8 cores 4.8. Free share 1 everywhere, films on a card counted
without processor work.

| House | What happens |
|---|---|
| Server without a card (4 cores), PC with a card (4 cores), PC without (8 cores) | Films 1–6 on the card; 7, 9 and 10 on the 8-core PC, 8 on the processor of the card's PC; 11 on the server, 12 and 13 on the card |
| The same with the card's PC off | Films 1–3 on the 8-core PC, 4 on the server, 5 on the 8-core PC, 6 on the server. Six films run fast enough |
| Server with a card (4 cores), PC without (4 cores) | Films 1–4 on the server's card, 5 and 6 on the PC. The seventh is refused; with a higher limit the server's card would take two more. Today the fifth is refused |
| Two PCs without cards, 4 cores each, one of them the server | Helper, server, helper, server: four films run fast enough. More go to both with the faster setting and smaller pictures, until the server is at its limit |
| 4K HDR film first, then two in Full HD; server 4 cores, helper 8 cores | The 4K film on the helper (1.63), both others on the server, so that they don't spoil it |
| One 4K HDR film, only 4-core processors | Nobody reaches 1.0: the server takes it, with the smaller picture from step 1. Weak PCs don't help with one heavy film |

From the trials: a PC without a card takes about one Full HD film comfortably with 4 cores, two with 6, three with 8
(worked out from a 4-core machine). 4K HDR needs about 8 fast cores.

## B5. Being a good guest on that PC

- Converters run at "below normal" priority, the worker itself at normal, so that a busy PC doesn't make it look lost.
- **In use** means: a key or the mouse in the last 5 minutes, a full-screen program, or other programs leaving less than
  half of the processor free *(start)*. With *Convert only when nobody uses this computer* on, no new films start then;
  films that can move without a stop do so if another machine would take them by steps 2 to 4; the others finish.
- With the switch off, a busy processor gets fewer films by its free share, and during a full-screen game the computer
  gets films only when no other can do them comfortably.
- **Pause** (icon, status page, Admin): no new films; running ones leave or finish as under "In use". **On battery**:
  the same, by itself.
- The PC is kept awake while a film counts there (B4), also while its converter rests because it is far ahead. A film
  the viewer has paused keeps it awake for 30 minutes at most *(start)*. Before sleep or shutdown the worker says
  goodbye.
- Memory: about 100 MB idle, 0.4 GB for each Full HD film, for 4K HDR 0.9 GB with 4 cores and 1.1 to 1.3 GB with 8.

Node can't do some of this on Windows, so the icon program does, in two roles. **A copy without an icon**, started by
the worker under its own account, keeps the PC awake, says goodbye before sleep and shutdown and measures what other
programs use; it works with nobody signed in. **The icon** starts in background mode for every account that signs in, in
tray mode only for the person who set it up. It reports keys, mouse, full screen and Remote Desktop of its own session.
A session in use whose icon reports nothing counts as in use.

## B6. Setup, names and updates on Windows

- **A set of its own, so that a server and its updates never touch it:** `vibe-worker.exe`, `VibeWorkerTray.exe`,
  `C:\Program Files\Vibe Worker`, `%ProgramData%\Vibe Worker`, tasks "Vibe Worker" and "Vibe Worker updater", registry
  key `HKLM\SOFTWARE\Vibe Worker` (not below `Vibe`), own AppId, sign-in entry, mutex and quit signal. The server's
  setup ends every program called `vibe` or `VibeTray`; these names are safe from it. The worker's setup stops only
  programs in its own folder. Server and worker can be installed side by side, although the wizard says it is no use.
- **The packed worker can only ever be a worker**, whatever it is started with. Today `vibe.exe` without the word
  `worker` is a full server and would open the real server's data. The worker and its updater ignore machine-wide
  `VIBE_*`, `KINORA_*` and `MEDIAMAX_*` settings.
- **Folders:** in both modes only administrators may write the program folder, wherever it is. The settings folder,
  which holds the worker's private key, opens only for SYSTEM, administrators and the account the worker runs as. The
  page's port and the icon's key for page tickets lie in a third folder: every account may read the port, only the
  person signed in at setup and administrators the key. Setup makes administrators the owner of all of them, also of
  folders that were there before, and refuses a folder that holds a Vibe server.
- Download: `vibe-worker-<version>-windows-x64-setup.exe` in the same release, about 65 MB (estimate), without the web
  app, help, fonts and `ffprobe`, which converting for a server doesn't need.
- **The background task** runs with few rights (LOCAL SERVICE) if updates work with it on GitHub's machine, else like
  the server (SYSTEM). If a card fails there, setup's script tests it once as SYSTEM too and uses that on this PC if
  only that works; the icon program then tests it in the signed-in person's session. Only when that is the one that
  works does the page offer "help only while you are signed in".
- **Switching between background and tray**, there and later from the status page or the icon, is started by the icon
  program, asks once for Windows' permission, and keeps name, server and keys.
- **The page** is served on 127.0.0.1:8485, or the next free port, which the worker writes to a file. Setup's last page
  starts the icon program: it shows "Starting…", waits until this worker answers with its own id, then opens the
  browser. After 60 s without an answer it says so and offers the log.
- **Updates:** the server names its own version; the worker's updater fetches exactly that one from GitHub, compares the
  checksum, waits until no film counts there (B4), and never goes back to an older one. Without a request from its
  server it does nothing. Before an update each icon leaves the small waiting script behind that the server's tray mode
  uses, so that it comes back afterwards.
- **Only the five latest releases stay on GitHub.** If the server's version is no longer there, helpers keep theirs and
  go on converting, Admin says "Update this server first" instead of showing Update, and the download offers the newest
  one, because a newer worker works with an older server. That, or GitHub not answering, is no failure: it is tried
  again every few hours. A Windows message comes only for a wrong checksum or a setup program that stopped.
- Until all helpers have the same FFmpeg version, films with one header can't move between their processors.
- Uninstalling removes program, tasks, sign-in entry and, if ticked, settings and keys.
- The release process builds it in a job of its own. The check "all server files are attached" must name both setup
  files, so that a release can never go out without the server's.

---

## Texts, help and records

- All new browser texts in the five languages, with real plural forms. New help article "Let other computers help",
  updated: transcoding, buffering, What's new. The intro of the section speaks of "other PCs, with or without a graphics
  card".
- `docs/decisions.md`: new entries replace those of 2026-12-01 about Basic mode, the limit and lost workers, and those
  of 2026-12-24 about making room by computer and about no smaller picture on workers. `docs/REMOTE_TRANSCODING.md`,
  `docs/INSTALL.md`, `CODEMAP.md` and `docs/backlog.md` follow.

## Tests

- **Here, on Linux:** every repair; the relay and "away" with a go-between that closes or silences the line for 2 s, 30
  s and 5 min, for both kinds of film, also closed on the worker's side only; a film that moves between encoders and
  codecs in Chromium, in Auto too; an Auto film whose card fails between two qualities; a card that hangs in mid-film;
  pairing with a computer in between, once swapping keys and once only passing messages on; every limit in B3; the
  sharing rule as a pure function with the examples above, each house also **without any card** and **with a card that
  fails in mid-film**; an evening with several films on one helper, after which its figure must still be right; a skip
  and a next episode with the server at its limit, for films that can move and films that can't; two starts at the same
  moment; every state of the pages with made-up data, in five languages, on a phone's width.
- **On GitHub's Windows machine:** install, update and uninstall of server and worker on one PC, in either order and in
  both modes, without disturbing the other; `vibe-worker.exe` started by a double click beside a server; who may write
  the folders, also outside `Program Files`; no converter left behind; the firewall rule after an update; the background
  account; keeping awake with nobody signed in; the icon back after an update.
- The checks for iPhone and Apple TV stay, no Mac builds.

## Before it goes out

Only a real home can show these. For each release I build a trial version first, and the owner may skip either trial.
What was skipped stands in the release notes.

**Release A** (one short look): a film that a card makes in HEVC, in Chrome or Edge on Windows, played through and then
moved to a processor. If it isn't tried, HEVC films keep one header (A2). A PC with Intel and NVIDIA together, if there
is one. A lost worker on an iPhone, a TV and a Jellyfin app.

**Release B** (one evening, one PC with a card and one without):

- Do the cards work in the background, before anybody signs in? AMD is said not to.
- Is the server found, with Windows asking no question?
- Real speeds, a pulled cable, sleep and waking up.
- A game or everyday work while a film is converted on the same PC, at "below normal" and at the lowest priority.

## Left to the builder

File and function names, table layout, message names, the look of the icon, the order of work within a release, and all
*(start)* values once something better is measured.
