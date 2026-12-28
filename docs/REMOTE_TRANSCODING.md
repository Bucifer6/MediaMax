# Remote transcoding workers

Another computer's GPU (or CPU) can transcode for a Vibe server. The other computer runs the same Vibe program in
**worker mode**; it needs no access to the library and no open ports.

```
server ── WebSocket (worker connects out) ── worker
   ▲  welcome, job.start {args}, job.signal, detect │
   │  hello, job.stderr, job.exit, job.alive,        │
   │  detecting, card.tested, goodbye                │
   │                                                 ▼
   │  GET  /api/v1/workers/media/<job token>  ◄── relay ◄── ffmpeg reads the film (range requests)
   └─ PUT  /api/v1/workers/out/<job token>/…  ◄── relay ◄── ffmpeg uploads ff.m3u8, segN.ts|m4s, init.mp4
```

The relay is a part of the worker program (from 1.0.64 on) and listens on 127.0.0.1 there, see *The relay*.

## Setting one up

1. **Admin → Server settings → Transcoding → Advanced → Remote workers → Pair a worker.** The server shows a key once
   (only its SHA-256 is stored) and the command to run.
2. On the other computer, install Vibe (it brings ffmpeg) and run
   `vibe worker --server http://<server>:<port> --key vw_…` (`vibe.exe` on Windows). The worker sends the key in its
   first message on the socket, never in a URL (0.9.0/0.9.1 workers sent `?key=`, which is still accepted). Pair each computer by
   itself, and run the worker once on it: a key is good for one program at a time. Options: `--ffmpeg <path>`
   (an FFmpeg of your own, 5.0 or newer), `--data <folder>` (default `~/.vibe-worker`), or the environment variables
   `VIBE_WORKER_SERVER`, `VIBE_WORKER_KEY`, `VIBE_WORKER_DATA`. Run it as a service to keep it up (a
   systemd unit, a Windows scheduled task at start-up, launchd).
3. The worker connects, runs **Detect hardware** on its own GPUs and sends the report. Its working methods appear in
   the entry's **GPU / method** list as `<worker name>: <method>`. Add one as an entry like a local GPU (conditions,
   limits, encoder settings and fallbacks all apply).
   Once each time it is started, and then every 6 hours, a worker of 1.0.64 or later compares its graphics cards with those
   of its last test, as the server does with its own (see *Hardware transcoding* in INSTALL.md). It tests only those that are
   new or have another driver, and sends the new report. Connecting again doesn't start a test.

The worker keeps its own data folder, so it never opens the database of a Vibe server on the same computer.

**Update the server first, then the workers.** Old and new versions work together, but a conversion only goes on through a broken
connection when both are 1.0.64 or later. With an older one on either side it ends with the connection, and the film moves or starts
again. A new worker also needs a new server on a PC that lists a virtual display before its NVIDIA card: a server of 1.0.58 to 1.0.63
can leave that card out until it is updated.

## What runs remotely

A job goes to a worker entry only when it reads a **local media file** through the server, encodes video, and names no
other local file: VOD transcodes, including image-subtitle (PGS, VobSub) burn-in. These stay on the server:

- Live TV and remote-URL sources (the input is not a library file);
- remuxes (cheap; nothing to gain);
- burn-in of text subtitles from a file or an embedded text track (the subtitles filter reads the file itself).

A film whose DTS sound is copied as its core (`-bsf:a dca_core`) needs a worker of 1.0.64 or later. An older one refuses the
command, and the film goes to its next entry.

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
  With less than 15 s it moves to the next entry (or this server's CPU with CPU fallback on). One that can't move, because its player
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

- **Films on one device of a worker make room for each other**, as on the server: one that starts or runs short has the others wait that
  are well ahead (see [PLAYBACK.md](PLAYBACK.md#conversions)). Films on its other devices (another card, or its CPU) and on other
  computers don't. A Windows worker takes part from 1.0.57 on.
- **The faster setting works on a worker too**, when its CPU does the converting and the entry's *Encoder settings* don't set a
  preset of their own.
- **A worker of 1.0.64 or later says when its connection is what is slow** (`waitsFor`, see *The relay*). Its film then keeps its
  preset, since a faster one wouldn't help, and nothing is remembered from it. From an older worker a slow connection looks just like
  a slow conversion, so its film gets the faster setting for nothing.
- **The picture never gets smaller**, in this film or the next, and no size is remembered for a worker. (In *Auto* the player can
  still choose a smaller one itself.)
- What films have shown about a worker is forgotten when it has run a new hardware test, not when it only connects again: it sends
  the report it has then. While the test runs it sends what it has found so far, first about its processor, then card by card. A
  card whose turn hasn't come yet keeps its last result and speeds. (Servers before 1.0.64 get the report at the end only.)
- **A Windows worker with an FFmpeg of its own** that doesn't know the pause keys can't make room. The server can't tell, so a film
  that asks for room there uses up its 20 seconds for that minute and gains nothing. The FFmpeg that comes with Vibe knows the keys.

## Failures

- **Worker offline** when a job starts: the entry is skipped.
- **Worker lost during a job** (disconnect, crash, network): a film waits for it, moves or starts again (see *When the line to a
  worker is gone*). It moves from the next segment, however far it got, and the dashboard reason reads
  *"Garage PC · RTX 4070: the worker disconnected; continued on this server's CPU"*. Any other job continues on the next entry at once.
- **Command fails on the worker**: the same steps as on a GPU of this server (tone-mapping curve, subtitles, tone-mapping
  and decoding on the CPU, then H.264 with the GPU's decoder again), then the next entry. A CPU has only the first of them. After a
  card a film goes to that worker's processor before any other processor. A conversion that fails after more than 10 s of work is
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

- Pairing a worker takes an administrator signed in on a device (an API key gets 403 `api_key_not_allowed`). Activity says
  who paired which worker, never the key. Listing, renaming and removing workers and their hardware test need an administrator,
  whose API key will do.
- The worker connects with its key. **Remove** works at once, whatever the worker does: its key stops working, its connection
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
- A worker that sends nothing for 60 s (the server pings every 20 s) is dropped, and its running jobs are lost (see *Failures*).
  One that keeps its conversions while its line is gone is asked every 5 s and dropped after 10 s. Time in which the
  server itself stood still doesn't count.
- Each restart of a job (a seek, a fallback) is a new run id on the worker, so the exit of a killed run can't end the
  run that replaced it.
- Use HTTPS (or a private network) between server and worker: media and keys travel over this connection.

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
- **What it can't do**: a worker that gets a film more slowly than it plays (0.65 times) leaves the picture standing for about 2 s
  after every 4 s. Auto then goes down in size, as it does on a slow connection of its own. That doesn't help, because the worker
  needs the same film for a smaller picture, and cost one stop of 37 s here, after which about 4 s of the film were missing.
