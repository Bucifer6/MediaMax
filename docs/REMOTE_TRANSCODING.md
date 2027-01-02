# Remote transcoding workers

Another computer, with a graphics card or without one, can convert films for a Vibe server. A Windows PC at home runs **Vibe
Worker**, a program of its own; any other computer runs Vibe itself in **worker mode**, by a command. Either way it needs no access
to the library and no open ports. The pages call it one of the *Other computers*; here it is a worker, or a helper.

```
server ── WebSocket (worker connects out) ── worker
   ▲  welcome, job.start {args}, job.signal, detect, update, …│
   │  hello, guest, job.stderr, job.exit, job.alive,          │
   │  detecting, card.tested, goodbye, …                      │
   │                                                          ▼
   │  GET  /api/v1/workers/media/<job token>  ◄── relay ◄── ffmpeg reads the film (range requests)
   └─ PUT  /api/v1/workers/out/<job token>/…  ◄── relay ◄── ffmpeg uploads ff.m3u8, segN.ts|m4s, init.mp4
```

The relay is a part of the worker program (from 1.0.64 on) and listens on 127.0.0.1 there, see *The relay*.

## Vibe Worker: a Windows PC at home

The help has it step by step for people (*Let other computers help*); [INSTALL.md](INSTALL.md#vibe-worker-another-windows-pc) has the
setup program. What happens underneath:

- **Finding each other.** The PC asks its home network by UDP broadcast on port 8484, whatever the web port is. A server answers with its
  id, name, version and web port, to home addresses only and with less than `/system/info` says to everybody. `VIBE_WORKER_SEARCH=0`
  switches that off. An address can also be typed: without a port 8484 is tried, then 80. The server's `/system/info` is read then, which
  shows that it can be reached. Only addresses at home are ever dialled.
- **Asking** (`/api/v1/workers/pair`). Each side has a pair of keys of its own (Ed25519), and no secret goes over the line. The PC
  says who it is and promises a random number, the server says who it is and its own number, then the PC keeps its promise and
  signs all of that, which shows that its key is its own. From
  both keys, both numbers and the server's address as the PC has reached it, both work out six digits. An administrator who is signed in
  on a device compares them and presses *Approve*. Only then the server stores the PC's public key.
- **Who may ask**: another computer on the home network that comes by itself or through a proxy that the server trusts, as long as
  *New computers may ask to join* is on (it is from the first day). Tailscale's addresses don't count as home, in a pairing as later. 20 may
  begin in 10 minutes, 5 of one address (10 in a container, where a whole house can have one); 10 requests may wait, 3 of one
  address, each for 10 minutes.
- **Every later line** (`/api/v1/workers/link`). The server proves itself first and says, signed, what that PC is to it: known, unknown or
  removed. Then the PC proves itself. New random numbers each time, so nothing said on one line is good on another. A server with
  another key is never taken for the old one: after it was set up anew without its backup each PC shows *Ask again*, and needs one more
  *Approve*. Of two servers from one backup only one may run, for both have the same key.
- **Approve** sets the PC to *Automatically*, or leaves it at *Only when the server is busy* if that was chosen for it before. When the same
  PC helped by the command until now, its old entry is set to *Never*, and what was chosen there counts for the new one. In Advanced mode its
  devices come onto the end of the list by themselves, cards before the processor, and go with *Remove*. Settings that were made by hand on the
  entries of the old one aren't taken over.
- **A new address of the server** is found by the same search after 30 s, by the server's id; where that doesn't get through, as with many
  containers, it is typed on the status page. A server that was typed with https is never looked for at a plain address.
- **A guest on that PC.** Converters run at a lower priority. No new films while it is paused, on battery, or in use if *Convert only when
  nobody uses this computer* is on: a key or the mouse in the last 5 minutes, a full-screen program, or other programs that leave less
  than half of the processor. Without that switch a full-screen program makes it wait until nobody else is comfortable. Windows stays awake
  while a film counts there, and for 30 minutes at most while its viewer has paused it.
- **Updates.** The server names its own version and nothing else, and helpers never go back. The PC fetches that release from GitHub,
  compares it with `SHA256SUMS.txt` and installs it once the server says that no film is there. It follows *Install updates
  automatically* on a server that updates itself (while that looks for new versions), else *Update the other computers automatically*;
  with either off an administrator presses *Update*. When the server's version is no longer on GitHub and a newer one is, Admin
  says "Update this server first", and the PC goes on with the version that it has.
- **On the PC** the settings with its private key lie in `%ProgramData%\Vibe Worker`, which opens only for administrators, SYSTEM and the
  account that it runs as; the page's port and the logs in `%ProgramData%\Vibe Worker Page`. Its page listens on 127.0.0.1:8485, or the next
  free port. Everybody at the PC can see its state there and pause it; only the person who set it up and an administrator
  (*Change settings…* in the icon's menu) can change more. It may run as a background task (LOCAL SERVICE, or SYSTEM where only that makes
  a graphics card work) or as a tray app.
- **Leaving.** *Change server*, *It isn't there*, and uninstalling with its settings say goodbye for good, and the server forgets the PC. An
  uninstalled one that couldn't say so goes with *Remove*.

One PC runs either Vibe Worker or the command, never both: each would get the films for the whole PC.

## By a command: Linux, a Mac, Docker

1. **Admin → Server settings → Transcoding → Other computers → Add another computer → Linux, Mac or Docker: pair with a command**, in
   Basic or Advanced mode. The server shows a key once (only its SHA-256 is stored) and the command to run.
2. On the other computer, install Vibe (it brings ffmpeg) and run
   `vibe worker --server http://<server>:<port> --key vw_…` (`vibe.exe` on Windows, where this goes on working too). The worker sends the key in its
   first message on the socket, never in a URL (0.9.0/0.9.1 workers sent `?key=`, which is still accepted). Pair each computer by
   itself, and run the worker once on it: a key is good for one program at a time. Options: `--ffmpeg <path>`
   (an FFmpeg of your own, 5.0 or newer), `--data <folder>` (default `~/.vibe-worker`), or the environment variables
   `VIBE_WORKER_SERVER`, `VIBE_WORKER_KEY`, `VIBE_WORKER_DATA`. Run it as a service to keep it up (a
   systemd unit, a Windows scheduled task at start-up, launchd).
3. The worker connects, tests its own hardware and sends the report. After that it measures how fast its processor and its cards
   are (see *How fast each device and each line is*), and the page says about how many films each manages. Once each time it is
   started, and then every 6 hours, a worker of 1.0.64 or later compares its graphics cards with those of its last test, as the
   server does with its own (see *Hardware transcoding* in INSTALL.md). It tests only those that are new or have another driver,
   and sends the new report. Connecting again doesn't start a test.
4. Choose under **Use it** when it is to help: *Automatically*, *Only when the server is busy* or *Never*. In Advanced mode it
   also needs entries: its working methods are in the **GPU / method** list of an entry as `<worker name>: <method>`. Add one
   like a local GPU (conditions, limits, encoder settings and fallbacks all apply).

The worker keeps its own data folder, so it never opens the database of a Vibe server on the same computer.

**Update the server first, then the workers that run by the command.** (Vibe Worker follows its server by itself.) Old and new versions work together, but a conversion only goes on through a broken
connection when both are 1.0.64 or later. With an older one on either side it ends with the connection, and the film moves or starts
again. A new worker also needs a new server on a PC that lists a virtual display before its NVIDIA card: a server of 1.0.58 to 1.0.63
can leave that card out until it is updated.

## What the two say to each other

Over the WebSocket go small JSON messages. Each side leaves out what it doesn't know, and ignores a message that it doesn't
know, so old and new versions work together. What an older worker doesn't say counts as not known, never as zero. `protocol.ts`
has the exact shape of each message.

| From the worker | What it says |
|---|---|
| `hello` | The first message: its key, version, computer, FFmpeg, and the address at which it has reached the server. From 1.0.64 on also `runs`, `startId` and `cardTests` (see below). Workers after 1.0.66 also say `guest` (how their computer is doing), `oneAddress` (all that they ask for a run comes from the address of this line) and `port` (the one that this line has at their computer) |
| `guest` | The same `guest` again when something in it has changed, or as the answer to `pause`: `paused`, `battery`, `inUse`, `onlyWhenUnused`, `fullScreen` (yes or no), `free` (what other programs leave of the processor, 0 to 1) and `freeMemory` (in bytes). null: it can't tell |
| `job.started`, `job.stderr`, `job.exit`, `job.error`, `job.alive` | How a run is getting on, and what it waits for (`waitsFor`) |
| `detecting`, `card.tested` | Its hardware test, and the test of one card. The report itself is large and goes by `POST /api/v1/workers/report` |
| `ticket` | It wants a ticket (see *Security*): `for: 'network'`, to test its line, or `for: 'report'`, for the hardware report of Vibe Worker |
| `line.tested` | How fast the line is, in Mbit/s: `down` to the worker and `up` to the server. null: that way couldn't be measured. Both null: the test was broken off, or couldn't be just now |
| `link`, and `proof` in its `hello` | Only Vibe Worker, instead of a key: who it is, and that it is that one (see above). Its `hello` also has `selfUpdate` when it can update itself |
| `update.state` | How far it is with the version that `update` has named: `fetching`, `fetched`, `installing`, `gone` (not to be had), `offline` (couldn't fetch it, tries again) or `failed` |
| `leaves` | Vibe Worker leaves for good: the server forgets it, as with *Remove* |
| `goodbye` | It leaves on purpose. `why`: `sleep`, `shutdown`, `update` or `stop` (after 1.0.66) |

| From the server | What it says |
|---|---|
| `welcome` | The first message on every line: the worker's name, and what becomes of the runs that it has named |
| `server` | Only to Vibe Worker, before its `hello`: who the server is, its proof, and what this PC is to it |
| `about` | Only to Vibe Worker, after the `welcome` and whenever it changes: its name here, the server's name and version, how many films count there, and what its page says of an update |
| `update` | Only to Vibe Worker: come to this version, the server's own. `install`: now; else it is only fetched |
| `job.start`, `job.signal` | Start this command; pause it, let it go on, end it |
| `detect` | Test the hardware, or only one card (`card`) |
| `pause` | `on`: take no new films from now on, or take some again. The worker keeps that over a restart. While it is paused it tests neither its speed nor its line |
| `ticket` | The ticket that it has asked for |
| `line.test` | Test how fast this line is |
| `speeds.test` | Measure anew how fast these devices are (`devices`: their keys in the worker's report) as soon as nothing is converted there |

The program for the command line knows two things about its computer: whether it is paused, and how much memory is free (not on
macOS). It looks at the memory every 30 s and says it again when it has changed by a quarter. Vibe Worker knows all of them.

Search and pairing, and the first words on a line of Vibe Worker, have a number of their own, `v: 1`. Every later version of the app goes
on speaking it, and every later server lets a helper that says `v: 1` in far enough to hear `update`: so a PC that was off for months
comes to the new version by itself.

## What runs remotely

A job goes to a worker entry only when it reads a **local media file** through the server, encodes video, and names no
other local file: VOD transcodes, including image-subtitle (PGS, VobSub) burn-in. These stay on the server:

- Live TV and remote-URL sources (the input is not a library file);
- remuxes (cheap; nothing to gain);
- burn-in of text subtitles from a file or an embedded text track (the subtitles filter reads the file itself).

A film whose DTS sound is copied as its core (`-bsf:a dca_core`) needs a worker of 1.0.64 or later. An older one refuses the
command, and the film goes to its next entry.

## Who gets a film

### Where the rule decides

In Basic mode as soon as a computer that is to help can be reached, and in Advanced mode when *Load balancing* is *Automatic*
(`placing.ts usesRule`). (In Basic mode a film that a helper has converted goes on by it also when no helper is there any more.)
Everywhere else the list decides, or this server's one method, as before.

*Use it* says when a computer is to help. One that has just been approved begins as *Automatically*, one that was paired by a command as
"not chosen yet". That and *Never* mean no films in Basic mode; in Advanced mode only *Never* does, whatever is in the list.

The rule is only for films that a worker could convert (see *What runs remotely*). Everything else goes by the order of the list
and never leaves this server.

### What it goes by

Everything is known in memory: no computer is asked when a film starts.

- **Who can take it** (`gpuSelect.ts buildChain`, `placing.ts notNow`): the computer is there, takes films, and has enough
  memory; the device isn't set aside, has room by its entry's own limit and NVIDIA's, and makes what the film needs. A helper
  needs 0.5 GB for a film up to 1080p, 1.3 GB for a larger source, and 2 GB when the picture made is larger than 1080p; films
  that it got in the last 60 s are taken off first. When its free memory isn't known nothing is asked.
- **What it has to spare** (`share.ts toSpare`): 1 divided by the sum of 1/speed over all films there, the new one included. A
  device that converts such films at 6 times their speed and has two already has 2 to spare with the third. For a helper the
  lines count as well: its own, and once for all helpers this server's, each divided by what the films on it need (the film's
  own bitrate plus what comes back). The lowest figure is the one that counts.
- **How fast a device is**: see *How fast each device and each line is*.

### The steps

1. Who would do it **comfortably**, with at least 1.5 to spare? Graphics cards come first, then the processors of helpers, then
   this server's; among equals whoever has most to spare. This server's card keeps a film unless a helper's card has more than
   1.25 times as much, and this server keeps it at all when it has more than twice as much as the helper: every start and skip
   takes longer there. A computer that is to help *only when the server is busy* is asked when nobody else is comfortable. So is
   one that was lost three times within an hour, until an hour has gone by without another loss, and for a week a device where films
   needed a smaller picture, when this one's is larger than that.
2. Who does it **well enough**, with at least 1.0? A processor needs 1.3 when a source above 1080p is on it. When this server's
   processor and a helper are about equally good (within 1.25), the helper gets it if its line has 1.5 to spare.
3. Nobody: this server takes it all the same, or a helper with more than 1.25 times as much. When this server is at its limit, a
   helper that has at least 1.0. Else the film is refused (503 `transcoder_busy`).

With *Automatic* the devices are the entries of the list, and this server's processor only while *Fall back to the CPU* is on.
When no computer of the list can be reached and this server has no entry of its own, its processor takes the film anyway. When
no entry's conditions fit a film they are left aside for it.

The numbers stand together in `share.ts shareLimits`. Choosing a machine and taking its place is one step, so two films that start at
the same moment never get the same last place.

### The limit

*Max concurrent transcodes* counts what this server converts itself: films (each once, whatever the number of its qualities),
live channels, Play To and converted downloads (`conversionLimit.ts`). What a helper converts doesn't count, but for muted
previews. A film that is already playing is never refused, and neither is a start that ends something here: the server goes
above its limit then. A film counts until all of it is made, which is minutes before its viewer is at the end. Others can start one from then
on, and the viewer's next episode goes ahead here all the same, up to 60 s after the end of the one before. When only computers are left that
are full, or too slow for one more film, another film begins in the place that its start frees here, also with *Fall back to the CPU* off, and
the films over there keep what they have.

### While a film plays

A film never moves just to even things out. It is asked anew where it goes on

- **at a skip or a change of quality**, for its converter begins anew there anyway. It stays where it is comfortable, unless
  that computer takes no new films or the film had to leave a better kind of machine before;
- **when its machine is lost or fails**: whoever has most to spare now gets it, not whoever came second at the start;
- **when it is too slow** (see *When a worker is too slow*);
- **when its computer takes no new films any more**, as when somebody has paused it: right after a finished part, with at least 15 s in
  hand, and only to a machine that does it well enough. Else it finishes there.

A film that can't go on elsewhere without a stop, because its player has one stream header for all of it, stays as long as its
machine is there and works. That is also why a worker makes HEVC or AV1 only when the film gets a header with each part, or when
another computer that could take it writes the same header (the same encoder and the same FFmpeg version). Else it makes H.264.

A film that is **prepared** before Play is only made where it would be comfortable, and everybody is asked again at Play.

### With a list

With the other ways of balancing the list decides, with a few rules for the entries of workers: one without a limit of its own
takes a further film only with at least 1.0 to spare; one whose computer is paused, set to *Never* or short of memory is left
out; and one that was lost three times within an hour comes last. With *Fall back to the CPU* off a new film is refused when
only full entries of workers are left.

### Seeing why

Each choice writes one line at the level `debug`, `Conversion <id>: goes to <device>, <x> to spare (<why>)`. The file of
*Download diagnostics* (Activity & logs) has the last 50 of them in `conversions.json`, with the figures of every device and
line, and names no film and no viewer there.

## How fast each device and each line is

- **The speed test** (`speedTest.ts`): after its hardware test each computer converts 10 s of a noisy Full HD picture with the
  server's own command, and on a graphics card one in 4K HDR too. The figure is the film made divided by the time it took, the
  start included. A slow device stops after 15 s, a fast one goes on until 5 s are over. The pictures are made on each computer,
  once. The one in 4K takes 0.9 GB of memory: it is made, and its test begins, only while 2 GB are free. Else the card has no figure for
  4K yet, and it is looked again after 10 minutes and then every hour (macOS doesn't say how much is free, so there it isn't asked;
  in a container with a limit it goes by what that leaves).
  A test waits for Vibe's own films and ends when one begins. When other programs used more than a tenth of the processor
  meanwhile it is made again later, after 10 minutes and then every hour, each time only once they have used no more than that for
  a minute: a computer that they keep busy has its first test and no other. One that is paused has none, not even the first, and
  a pause ends one that is running. This server tests itself only when another computer could get films, or *Automatic* is chosen,
  and its processor anew when the setting *Threads* has changed. A computer that goes down in the middle of a test isn't put
  through it again at each start: a note in its data folder (`speed-test-….json`) says which device it was, and that isn't tested
  any more until somebody presses *Detect hardware* or it has another driver. The log says so. (When only Vibe was ended hard, as by
  an update on Windows, the computer has been on ever since: then the device is tested once more. When Vibe is ended hard in that
  test too, the device isn't tested any more either: a container that has too little memory for the test can end like that each time.)
- **Other kinds of film** are worked out from that (`deviceSpeed.ts speedFactors`): 4K, HDR, 50 pictures a second, other sizes
  and settings. [PERFORMANCE.md](PERFORMANCE.md#who-converts-a-film-measured) has what was measured.
- **No figure yet**: a processor counts as 0.5 for each thread, 4 at most, a card as 4 (2 for sources above 1080p).
- **Films correct the figures**, for each device and kind of film. What a film shows is its measured speed times the number of
  conversions that are at work there just then. The median of the last five films counts, over restarts too. A value below the
  figure counts from 60 s of film on, one above it from 420 s on, for an opening is made several times as fast as the rest. A film
  that goes on elsewhere since the device was too slow for it has shown that after 16 s, so the next one doesn't begin there again
  (not when the line was what was slow, or the disk, nor beside a live channel). What films have shown with the faster setting is
  the most that counts for a slower one, unless newer films in that one have shown better. With another FFmpeg, driver or card they count no
  more, nor those of this server's processor with another number of *Threads*.
- **The line** (`workers/line.ts`): 20 s after a worker has connected, at most once a day and only while nothing is converted
  there, random bytes go for 3 s each way (48 MB at most on the way back) over `GET` and `PUT /api/v1/workers/line`, counted where
  they arrive. Not while the computer is set to *Never*, is paused, runs on battery or has a program on its whole screen. A film that
  begins ends the test at once. After that films correct the figure while one of them waits for the network. This server's own
  line is as fast as its network card says. A line that hasn't been measured is left out.
- **Nobody is left out for good.** When a figure alone has kept a kind of film from a device for a week, what films have shown of it
  goes, with the faster setting too: at the next such film that begins while the device has nothing to do. That holds for this server's
  own devices as well: half a minute in which something else ran here gives films to a slower computer for about a week, not for good.
  A helper's device is measured again then. This server's test stands: it is made again by itself when other programs have disturbed
  it, and with every hardware test of the whole computer. A line is tested again after a day. A size that films needed on a device
  holds for a week as well: then the next one that goes there begins in its full size.

## How a job runs

`TranscodeJob` builds the command as for a local GPU, with the **worker's** detect results and ffmpeg capabilities
(its report's encoder and filter lists: tone-mapping paths, GPU overlay, curves). `startRemoteJob` (registry.ts)
rewrites it (`protocol.ts rewriteArgsForWorker`): the input becomes `…/workers/media/<token>` and the HLS output
`…/workers/out/<token>/` with `-method PUT` (`temp_file` is dropped: HTTP has no rename; the server writes each upload
to `<file>.<number>.part` and renames it). A worker of 1.0.64 or later then puts the addresses of its own relay in their
place (see *The relay*). The job token is random and belongs to one run. A `RemoteProcess` stands in for
the ffmpeg child process: stderr and exit come from the worker, and kill / SIGSTOP / SIGCONT (the pauses) are relayed.
The server always sends the signals; a Windows worker, which has none, turns them into its FFmpeg's pause keys
(`pauseControl.ts`, as the server does on Windows). This needs the FFmpeg that comes with Vibe and a worker of 1.0.57 or later;
others run on at full speed. `job.signal` also says whether anything of the run has arrived (`atWork`): only then does an
FFmpeg that doesn't answer the key count as one that can't be paused. (A worker with a relay sees that for itself, too.)

The media address stops working as soon as the run ends. A film's last segments can arrive after that, so its upload
address stays for as long as they keep coming: 5 s without anything new ends it, and an upload that stands still for
5 s is broken off, counts as lost, and its segment is made again. A segment that is there already is never written over,
and the server doesn't end a run while one of its segments is on its way. When the film is stopped or its worker is
removed, all its addresses go at once (404), and what is being sent or received then breaks off.

In fMP4 every run begins with a stream header, which its segments can't be played without. FFmpeg always uploads it as
`init.mp4`; the server keeps it under the run's number (`init3.mp4`), so that a later run doesn't replace it. A segment that
arrives before its header waits for it. When the header hasn't even begun to arrive 5 s after the first segment, or the run is
over without it, the run's segments are thrown away and made again.

Uploads are read in full before they are written: ffmpeg 6.1 closes its connection right after the last chunk without
waiting for the answer, and with a file stream applying backpressure Node dropped the unread rest as "aborted".

## The relay

FFmpeg takes a line that breaks for the end of the film, and never sends a segment twice. On a worker of 1.0.64 or later it therefore
doesn't talk to the server itself but to the relay of its own worker program (`worker/relay.ts`), which listens on 127.0.0.1, on a port
that the system chooses. The command still comes with the server's addresses and is checked with them; only then the worker puts
those of its relay in their place.

- **Reading**: when the film breaks off, the relay asks the server for the rest from the byte where it broke, and FFmpeg sees nothing
  of it.
- **Sending**: each upload is taken whole and sent until the server has it, one after the other, in the order in which FFmpeg has
  begun them. So a playlist never arrives before the segment that it names.
- **The end of a run**: `job.exit` is sent when the server has the last upload, not when FFmpeg ends. When the server ends a run, what
  still waits is thrown away, also when FFmpeg is already done.
- **A run that the server no longer knows** (it answers 404 `not_found`) is ended with `job.error` and the server's words.
- **Signs of life**: `job.alive` goes out about every 5 s while FFmpeg takes or sends anything, and none while it hangs. It also says
  what the run mostly waited for in the last 8 s (`waitsFor`): `network`, `converter`, or null in its first 8 s.
- **Proxies**: FFmpeg doesn't get the variable `http_proxy` of the worker's environment, since it would ask the proxy for its own
  computer too. The worker itself doesn't use one either: it needs a direct way to the server.
- The relay uses the address at which the worker's connection has reached the server, so it needs no answer from a name server later.

## When the line to a worker is gone

What happens depends on the worker's first message (`hello`). A worker that can keep its conversions names those it still has there
(`runs`, an empty list when it has none). Workers up to 1.0.63 don't, and lose everything with the line (see *Failures*).

- **While the line is gone** the films on a worker that keeps them are *away*, not ended (`RemoteProcess.away`). What the server waits
  for only so long, such as a segment that is on its way or a missing stream header, isn't counted as lost meanwhile. Segments that
  arrive all the same are taken. Everything else that ran there ends, as on an older worker.
- **At the worker** FFmpeg goes on for up to 120 s after the first loss, and its finished segments wait in the relay. The worker tries to
  connect 1, 2, 4 and then every 5 s, each time counted from the start of the last try, after 2 minutes every 10 s, after 3 minutes
  every 20 s, and after 4 every 30 s. It gives a line up when it hears nothing from the server for 10 s (the server pings every 5 s).
  Whether a server can do all this the worker knows from its last `welcome`: without `runs` in it everything ends with the line, and it is
  given up after 60 s.
- **When the worker is back**, the server's first message (`welcome`) has an answer for each conversion that the worker has named:
  `keep` (it goes on), `pause` (its film has enough for now) or `end` (nobody wants it any more, or the server has been restarted
  and doesn't know it). One that the worker doesn't name is over: well when all of it is on the server, else it is lost, which
  counts as nobody's failure. A conversion that the worker has named and that gets no answer ends there, so all of them do when the
  server is an older one by now.
- **What the server has missed**: after `keep` and `pause` the worker sends the last 4000 characters of what FFmpeg has said, also before
  the break, since a line can be dead for a while before anybody knows, and how it ended if it has. The server keeps 4000 characters as
  well, and the worker fills up fewer with empty lines, so nothing stands there twice. The word that a conversion has ended can be lost
  with the line as well, so the worker goes on naming it for 30 s, and says why and that it has ended once more when the server answers
  `keep` or `pause`. Of a conversion that hasn't ended it says once more what that waits for (`waitsFor`), if it can tell: the server
  forgets that when the line goes, and a conversion that gets no film gives no sign of life with which it would hear it. FFmpeg's words and
  this are marked `again`. What they say counts, but not that they come: only what is new is a sign of life, or an FFmpeg that hangs would
  get its whole time again with each break.
- **What a film does meanwhile** goes by what is in hand: what its player has, and the finished segments after that on the server.
  With less than 15 s it moves to another machine: by the rule to whoever has most to spare now, by a list to its next entry (or this
  server's CPU with CPU fallback on). One that can't move, because its player
  has one stream header for all segments and the next machine writes another, or because there is no other machine, has its player
  start again at the same place (410 `start_again`, see [API.md](API.md)): only when that has used up its film, and not in the first
  5 s. When the server can't tell what the player has, both happen 15 s after it first asked for a missing segment, but a machine that
  may write the same header is tried after 5 s already. Otherwise a paused film just waits.
- **After 60 s** the server gives up the conversion there. The film can still go on at the worker, with a new one, when that is back
  before the player has used up its film.
- **When its conversion is over** (after a goodbye, after 60 s, or on an older worker) a film that can move does so at once. If the
  worker is there again first, a new conversion begins there at once, also when it turns out only then that the worker no longer has
  the old one.
- **When nothing was being converted for a film as its worker went** (its viewer has gone back to finished segments, for example),
  there is no conversion to lose. Such a film goes by what is in hand for as long as the worker is gone, on an older worker too, and
  the 60 s don't apply to it.
- None of this counts as a failure: no try is used up, and *If it fails: Stop* doesn't keep a film on a computer that is gone.
- **A worker that leaves on purpose** says `goodbye`. Nothing new is started there from then on, and its films are away at once.
  The server says nothing more on that line, and cuts it when the worker hasn't closed it 10 s later. The worker does that when it is
  stopped (Ctrl+C, SIGTERM, on Windows also when its window is closed): it ends its converters, and has 2 s for the segments that they had
  finished. A worker that is ended hard says nothing: on Windows its converters end with it, elsewhere by themselves, as soon as they
  miss the relay. (One that is paused just then misses nothing. It ends with the service or the container that the worker runs in.)
- A list of more than 1000 names, or with a name of more than 200 characters, is not taken: that worker counts as an older one.
  The whole `hello` must also fit into one message of 64 KiB (1000 names of 30 characters do). A longer one closes the connection
  before it is read, so such a worker doesn't get in at all.

## When a graphics card is set aside

A graphics card that fails in a film, on a worker or in the server itself, is set aside, but only once that was shown to be its fault:
another device has made the very part of the film at which it failed, and the processor of its own computer hasn't failed in that film
as well. Until then only that film avoids the card, for 10 minutes, also when its player starts it again. So a single card with *Fall
back to the CPU* off is never set aside. Never to blame is a card when

- NVIDIA has no free place for one more film. The film goes to the next entry at once.
- the film is damaged there or can't be read, or the segment disk is full.
- its worker went away, had no network, refused the command or couldn't start its converter.

A film that begins meanwhile goes to another graphics card of the list, whatever the way of balancing. Behind the last of them, and
before the first processor of the list, comes the processor of the card's computer, unless *Fall back to the CPU* is off or that
processor has an entry of its own. With no other card left it stands where the card was. Films that run well on the card stay on it.

A card that is set aside gets no conversions until it has passed a test of its own. The server keeps the times: at once, after 1, 5 and
30 minutes, then every hour, and whenever Vibe starts on the card's computer. (One that fails in another film within a day of passing
has to wait for an hour first, then twice as long each time.) The worker only tests, and answers.

- **The question** is a `detect` that names one card (`card`: the method, and the key that the worker's own report has for the card).
  Nothing else comes from the server, no command, path or number: the worker looks the card up in its last report and does one short
  conversion on it, as its hardware test would. That waits for a hardware test that is running.
- **The answer** is `card.tested`: `works`, `fails` (also for a card that isn't in its report) or `busy`, as when an NVIDIA card has no
  free place. After `busy`, or without an answer within 60 s, the server asks again 5 minutes later. The report stays as it is, and so do
  the figures of the worker's other devices. Only when that report says that the card doesn't work, and it has passed now, the worker
  tests this card with everything afterwards and sends a new report. An answer that the server hasn't asked for changes nothing.
- **A start of Vibe** shows in the worker's first message: `startId` is another one each time the program starts. When the worker only
  connects again, or the server has been restarted, it is the same, and nothing is tested because of that.
- **While the worker is gone** nothing is asked and nothing counts as failed, also when its line closes in the middle of a test. A test
  that is due runs within a minute after it is back.
- **Workers up to 1.0.63** can't test a single card (their first message has no `cardTests`). They run their whole hardware test, which
  takes about a minute, so only at once, after 30 minutes and then every hour. A new report in which the card works brings it back. When
  such a worker starts, the server can't tell that from a new connection.

## When a worker is too slow

In this order, each only when the one before it hasn't helped:

1. **Films on one device of a worker make room for each other**, as on the server: one that starts or runs short has the others
   wait that are well ahead (see [PLAYBACK.md](PLAYBACK.md#conversions)). Films on its other devices (another card, or its CPU)
   and on other computers don't. A Windows worker takes part from 1.0.57 on.
2. **The faster setting**, when its CPU does the converting and the entry's *Encoder settings* don't set a preset of their own.
   Not when the worker says that its connection is what is slow (`waitsFor`, see *The relay*): that wouldn't help.
3. **Another machine**, whether the converter or the line is what is slow: when somebody else would do the film well enough and
   at least 1.25 times as fast as it gets on now, it goes there right after a part. For that this server may go above its limit.
   The film must be able to change machines without a stop, and this server to read the file fast enough. The film then avoids
   that device, or with a slow line that whole computer, for as long as it is open, as long as somebody else takes it. With a
   list the next entry with room that is so much faster gets it. *Admin → Overview* says *"Moved from Garage PC: it was too slow
   for this film"*. The same goes the other way: a film that is too slow on this server goes to a helper.
4. **A smaller picture**, when the converter is what is slow and nobody else would take the film: at once where the player can
   take one, else with the next film. The size is remembered for that device, as it is for this server's (by the rule for a week: see
   *Nobody is left out for good*).

- **An older worker** (up to 1.0.63) doesn't say what it waits for, so a slow connection looks just like a slow conversion. Its
  film gets the faster setting, perhaps for nothing, but neither moves nor gets a smaller picture.
- **In *Auto*** the player hears with each part that help is on its way while the film is about to move, so that it waits
  instead of going down in size.
- What a film needed on a worker (the faster setting, a smaller size) is forgotten when that has run a new hardware test, not
  when it only connects again: it sends the report it has then. How fast it is is another matter, see above. While a hardware
  test runs the worker sends what it has found so far, first about its processor, then card by card. A card whose turn hasn't
  come yet keeps its last result and speeds. (Servers before 1.0.64 get the report at the end only.)
- **A Windows worker with an FFmpeg of its own** that doesn't know the pause keys can't make room. The server can't tell, so a film
  that asks for room there uses up its 20 seconds for that minute and gains nothing. The FFmpeg that comes with Vibe knows the keys.

## Failures

Where the rule decides, "the next entry" is whoever has most to spare at that moment.

- **Worker offline** when a job starts: the entry is skipped.
- **Worker lost during a job** (disconnect, crash, network): a film waits for it, moves or starts again (see *When the line to a
  worker is gone*). It moves from the next segment, however far it got, and the dashboard reason reads
  *"Garage PC · RTX 4070: the worker disconnected; continued on this server's CPU"*. Any other job continues on the next entry at once.
- **Command fails on the worker**: the same steps as on a GPU of this server (tone-mapping curve, subtitles, tone-mapping
  and decoding on the CPU, then H.264 with the GPU's decoder again), then the next entry. A CPU has only the first of them. With a
  list, after a card a film goes to that worker's processor before any other processor. A conversion that fails after more than 10 s of work is
  tried again on the same card first, but only once in each film.
- **Conversion stuck on the worker** (nothing at all arrives from it for 20 s, or 40 s at its start): it is started again once. When
  that one gets stuck too, the film goes to the next entry at once. When the film's file can't be read fast enough just then, it is
  tried again on the same card instead. In *Auto* the time counts for all sizes of the picture together, since a player that gets
  nothing changes the size sooner than that.
- **The converter can't be started on the worker** (on Windows something else can hold its file for a moment): it is tried once more half
  a second later. When that fails too, the server hears why, and the film goes on as when a command fails. The card isn't to blame.
- **Two programs with one key** take each other's connection away, and neither has the conversion that began on the other's. From 1.0.64
  on a worker that is replaced says so in its log and only comes back after a minute; its conversions go on for up to 120 s, as after any
  break. Older ones are back after a second. A film whose conversion was lost like that three times in a row, without a new segment in
  between, treats the worker as gone: it goes to the next entry, or its player starts again, and for 10 minutes it doesn't use that
  computer.
- **Server lost** (no network, a computer that slept): a worker that hears nothing from the server for 10 s (60 s from a server up to
  1.0.63) connects again, and its conversions go on meanwhile (see *When the line to a worker is gone*; with such a server they end). A
  try to connect that has no answer after 3 s is given up, or after 15 s while the worker has no conversion: a name server can take
  longer than 3 s to say where the server is. When its key was removed, its conversions and the worker itself end.
- **Segment disk full on the server**: the upload is answered with 507. The film keeps its whole segments and goes on when
  there is room, on the same worker.
- **Report not taken**: after Detect hardware the worker waits 30 s for the server to take the report, then goes on with a
  warning in its log.

## Security

- Pairing or approving a worker takes an administrator signed in on a device (an API key gets 403 `api_key_not_allowed`). Activity says
  who let which worker in, never a key or a code.
- **What an approved computer can do, and what it can't.** It reads the films that it converts and decides their picture. It gets no
  accounts, library or settings, and never a film's title or a viewer's name. That is why the six digits are compared each time. A
  false server could approve a PC itself and use its computing power, but gets nothing from the real one; the last page of the setup sends people to
  look whether their server lists the PC. Somebody who can redirect traffic inside the home network can get in between on plain HTTP; only https
  prevents that.
- A helper checks each command with the same strict list, whoever its server is, and takes no address for an update from it. Listing, renaming and removing workers and their hardware test need an administrator,
  whose API key will do.
- A request that is no run's, the test of the line, needs a **ticket** instead of the key: the worker asks for one on its line
  and shows it in the header `x-worker-ticket`, never in an address. A ticket is good once, for 30 s, for this worker, this
  purpose and the address of its line, and gone with that line. The server keeps only its SHA-256, and four of a worker at most.
  The access logs leave the header out.
- **A run belongs to the computer that has it.** A worker at home that says so (`oneAddress`) gets its films, and hands in what
  it makes of them, only from the address that its line comes from, or came from last. Any other address hears 503 `not_now`,
  not 404, since that would end the run. From 1.0.67 on this is checked at each request for a worker at home, behind a trusted
  proxy by the address that the proxy names.
- A worker by the command connects with its key, Vibe Worker with its proof. **Remove** works at once, whatever the worker does: its key stops working, its connection
  is cut, its conversions end and their addresses go. Its films go on elsewhere as after a goodbye (see *When the line to a worker
  is gone*). A removed worker that connects again is refused (code 4001): the program exits and asks to be paired again.
- The media and upload endpoints accept only a live job's token (uploads also a film's last segments, see *How a job runs*);
  uploads are limited to HLS output file names, and to 512 MB for a segment and 4 MB for a playlist or a stream header.
- Of what a worker says about itself in its first message the server keeps only the fields that it knows, each as text or a yes.
- The worker only runs commands that pass a strict allow-list (`validateWorkerArgs`), checked as they came and as they will run
  (on Windows without `-nostdin`, so that the pause keys are read): only the options the transcoder
  produces for a remote job, each with the values it can take; exactly one input (a media URL of its server's worker
  API) and one output (an upload URL there); filter graphs made only of the pipeline's filters, with no option that names
  a file. Filter graphs may not use ffmpeg's quoting or escaping (`'`, `"`, `\`), which could hide a filter from the
  check, nor option names starting with `/` (ffmpeg 7+ reads those values from a file). The input is opened with
  `-protocol_whitelist http,https,tcp,tls,httpproxy`, so what the server returns can't point ffmpeg at local files.
  ffmpeg runs in an empty folder. A test runs every command shape the transcoder builds (every GPU type, tone-mapping
  path and audio filter) through the check.
- The worker's relay can only be reached from its own computer, and answers only for the addresses of the runs that are at work there.
  It passes on nothing but their film and their uploads, follows no redirect, and names no address in the log.
- A connection that hasn't said `hello` after 10 s is closed, and at most 5 of one address and 30 in all may be open without one; the next one
  gets 429 with `Retry-After`, and the worker tries again.
- A worker that sends nothing for 60 s (the server pings every 20 s) is dropped, and its running jobs are lost (see *Failures*).
  One that keeps its conversions while its line is gone is asked every 5 s and dropped after 10 s. Time in which the
  server itself stood still doesn't count.
- Each restart of a job (a seek, a fallback) is a new run id on the worker, so the exit of a killed run can't end the
  run that replaced it.
- Use HTTPS (or a private network) between server and worker: films travel over this connection, and the key of one that runs by the command.

## Verified

An end-to-end run in CI-like conditions (no GPU): a server and a worker as two processes, a film transcoded on the
worker's CPU (segments fetched by the player, dashboard naming the worker), then the worker killed mid-stream and the
stream continuing on the server from the next segment. GPU paths on a worker use the same pipeline builders as local
GPUs and its own detect report; they were not run on real remote GPUs here.

For 1.0.64, on one computer with 4 processor threads and no GPU, with the FFmpeg that comes with Vibe:

- **The line breaks** (`scripts/worker-drops.mjs`; CI runs `short` for pull requests). 16 cases of 2 s and 30 s, and 6 of 5 minutes: closed,
  silent, or closed at the worker's side only. All films came through with every picture and without a decoder error. The picture
  stood still only in films that have one stream header and had to be started again: for 0.9 s at most. In 4 of the 16 the players asked
  for a stream header with each segment, as the web app does in Chrome and Edge, and in one of these for *Auto* as well: that film went
  on at an encoder with another header without a stop.
- **A film that changes its encoder, in Chromium** (HEVC with FLAC sound, 720p; stand-ins for two graphics cards). From AV1 to H.264, on to
  another H.264 encoder, and over both changes again after a skip back: at most 0.15 s between two pictures. In Auto, from AV1 to H.264
  once, at a step down to 360p, and then up again to 720p, also over a line with a latency of 300 ms: 0.12 s. With one
  header for the whole film the picture stops for good at the first change; that is why the server has such a player start again
  instead.
- **A start again in mid-film**: a film in 540p, with H.264 before and after, stood still once, for 1.3 s and 1.7 s in two runs. It went
  on with the same file, quality, sound track and subtitle at the same place, without a message. The film above, from AV1 to H.264, stood
  still for 2.1 to 2.3 s in three runs, which is over the 2 s it should take. In two of them the picture stopped once more half a second
  later, for 0.3 s.
- **A part that takes 16 s**: the web app asks for it again after 10 s. The picture stood still for 5.8 s, and the film went on by itself.
- **An evening**: 14 films of 72 s through one worker, the last six two at a time, with 18 breaks of 2 to 25 s. Only 4 of
  them came during a conversion, because films this short are converted within about 10 s; in 3 others a film began while the line was
  broken. Every picture came. One film stood still for 11 s: its line went silent as it began. At the end no converter, no segment and
  no connection of a film was left. The server's memory rose, because each film began with a new sign-in; that levels off. The worker's
  stayed level.
- **A second run, for the memory alone**, made after the evening with one sign-in per player: 5 films without a break, then 30 with a
  break during each conversion. The films were fetched as fast as they came (about 12 s each), and each break took about 1.5 s and was
  never a silent one. The server had 205 MB after the 5 films and 215 MB after 10, 20 and 30 with a break, the worker 113 MB
  and then 114 to 116 MB.
- **HTTPS** with a certificate of an authority of our own (`NODE_EXTRA_CA_CERTS`): a film comes through; a certificate for another
  name, or of an unknown authority, is refused. The same with the packaged program for Linux.
- **What it couldn't do in 1.0.64**: a worker that got a film more slowly than it plays (0.65 times) left the picture standing for
  about 2 s after every 4 s. Auto then went down in size, as it does on a slow connection of its own. That didn't help, because the
  worker needs the same film for a smaller picture, and cost one stop of 37 s here, after which about 4 s of the film were missing.
  Since 1.0.67 such a film goes to another machine when one takes it (see *When a worker is too slow*).
